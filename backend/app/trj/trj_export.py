"""Build ALG-style report exports for the latest TRJ ingest run (DB-only).

Reports are sourced exclusively from the database by reusing the same run
resolution and analytics-row query the DB-Check validation uses (so the export
reflects the latest uploaded TRJ run with no client-side aggregation).

Volume — single .xlsx mirroring the visible "Totals" sheet of the ALG report:
    Row 1 : Project ID & Loc, <project-location id>
    Row 2 : TIME, <movements present...>, Total
    Rows  : one per continuous 15-min interval (zero-filled), counts per movement, row Total
    Last  : Total, <column sums...>, <grand total>

Class — multi-tab .xlsx mirroring the ALG report: one worksheet per movement
(ET, WT, ...) with the FHWA1..FHWA13 breakdown, plus a final "Totals" sheet with
the movement pivot. Each sheet:
    Row 1 : Project ID & Loc, <project-location id>
    Row 2 : TIME, FHWA1..FHWA13, Total      (movement sheets)
            TIME, <movements...>, Total      (Totals sheet)
    Rows  : one per continuous 15-min interval (zero-filled)

Speed — single .xlsx, one row per detected trajectory:
    Row 1 : Object Class, Entry, Exit, Lane, Entry Time, Exit Time, Speed
    Rows  : object class / entry / exit / lane / speed from the DB; Entry and Exit
            Time computed as file_start + start_frame|end_frame / 25 fps, where
            file_start is parsed from the TRJ filename's capture timestamp.
    Write-only .xlsx so Excel can display Entry Time and Exit Time with seconds
    instead of applying its default minute-only CSV date format.
"""
from __future__ import annotations

import io
import re
from contextlib import contextmanager
from datetime import datetime, timedelta
from typing import Any, Iterator

import openpyxl
from openpyxl.cell import WriteOnlyCell
from openpyxl.utils import get_column_letter
from sqlalchemy import text

from app.db import get_engine
from app.bt.bt_parse import floor_to_15_min, get_project_base
from app.bt.bt_trans_object import sql_coalesce_speed
from app.trj.trj_object_selection import TRJ_BEST_OBJECT_LATERAL_SQL
from app.trj.trj_validate import (
    _latest_trj_run,
    _trj_analytics_rows_for_run,
    _trj_run_by_trans_id,
    _type_tokens_from_value,
    fetch_saved_alg_report_intervals,
)

_INTERVAL_STEP = timedelta(minutes=15)
_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_XLSX_MAX_ROWS = 1_048_576
# Frames per second used to turn trajectory frame numbers into wall-clock times.
_FPS = 25.0
# Date formats used by the ALG reports.
_TIME_NUMBER_FORMAT = "mm/dd/yy hh:mm AM/PM"          # Volume/Class TIME column (Excel)
_SPEED_TIME_NUMBER_FORMAT = "m/d/yyyy h:mm:ss"        # Speed Entry/Exit Time columns (Excel)

# Canonical turning-movement order for report headers/sheets. Only movements that
# actually have data are emitted; any non-standard movements are appended sorted.
_MOVEMENT_ORDER = [
    "NL", "NT", "NR", "NU",
    "SL", "ST", "SR", "SU",
    "EL", "ET", "ER", "EU",
    "WL", "WT", "WR", "WU",
]

_FHWA_CLASSES = list(range(1, 14))  # FHWA1..FHWA13
_FHWA_COLUMNS = [f"FHWA{n}" for n in _FHWA_CLASSES]
_FHWA_TOKEN_RE = re.compile(r"^FHWA(\d{1,2})$")
_SPEED_HEADERS = ["Object Class", " Entry", " Exit", " Lane", " Entry Time", " Exit Time", " Speed"]


def _parse_interval(value: Any) -> datetime | None:
    """Coerce an analytics-row interval_start (ISO string or datetime) to a naive 15-min slot."""
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str) and value.strip():
        try:
            dt = datetime.fromisoformat(value)
        except ValueError:
            return None
    else:
        return None
    dt = floor_to_15_min(dt)
    if dt.tzinfo is not None:
        dt = dt.replace(tzinfo=None)
    return dt


def _combined_project_location(
    project_code: str,
    location_id: str,
    run_payload: dict,
    run_location_id: str | None = None,
) -> str:
    """Build the '25-360203-002'-style Project ID & Loc label."""
    extra = run_payload.get("extra_params") if isinstance(run_payload, dict) else None
    extra = extra if isinstance(extra, dict) else {}
    project_code = (project_code or extra.get("project_id") or "").strip()
    location_id = (location_id or run_location_id or extra.get("location_id") or "").strip()
    base = get_project_base(project_code) or project_code
    loc = f"{int(location_id):03d}" if location_id.isdigit() else location_id
    if base and loc:
        return f"{base}-{loc}"
    return base or loc or "TRJ"


def _ordered_movements(present: set[str]) -> list[str]:
    ordered = [m for m in _MOVEMENT_ORDER if m in present]
    extras = sorted(m for m in present if m not in _MOVEMENT_ORDER)
    return ordered + extras


def _fhwa_classes_from_types(types: Any) -> list[int]:
    """FHWA class numbers (1-13) present in an analytics row's type tokens."""
    tokens = types if isinstance(types, list) else [types]
    classes: list[int] = []
    for token in tokens:
        match = _FHWA_TOKEN_RE.match(str(token or "").strip().upper())
        if match:
            number = int(match.group(1))
            if 1 <= number <= 13:
                classes.append(number)
    return classes


# Sentinel column key for the bicycle class in the Class report grid (FHWA
# numbers are 1-13, so a string key can never collide).
_BIKE_COLUMN = "BIKE"


def _row_is_bike(types: Any) -> bool:
    """A row is a bicycle when it carries a BIKE token and no FHWA class.

    Bikes are non-FHWA (not a motor-vehicle class). Mirrors the frontend
    TrjAnalytics `trjRowIsBike` so on-screen charts and exports agree.
    """
    bike = False
    for token in _type_tokens_from_value(types):
        upper = str(token or "").strip().upper()
        if _FHWA_TOKEN_RE.match(upper):
            return False
        if "BIKE" in upper:
            bike = True
    return bike


def _continuous_intervals(intervals: set[datetime]) -> list[datetime]:
    """Every 15-min slot from the earliest to the latest interval, inclusive."""
    if not intervals:
        return []
    current, end = min(intervals), max(intervals)
    slots: list[datetime] = []
    while current <= end:
        slots.append(current)
        current += _INTERVAL_STEP
    return slots


@contextmanager
def _open_run(
    project_code: str, location_id: str, run_trans_id: str | None
) -> Iterator[tuple[Any, dict[str, Any]]]:
    """Yield (connection, run) for the target TRJ run, or raise LookupError."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")
    with engine.connect() as conn:
        run = _trj_run_by_trans_id(conn, run_trans_id=run_trans_id) if run_trans_id else None
        if not run:
            run = _latest_trj_run(conn, project_code=project_code, location_id=location_id)
        if not run:
            raise LookupError("No completed TRJ ingest run found for this project/location.")
        yield conn, run


def _object_class(types: Any) -> str:
    """First FHWA token (e.g. 'FHWA2') from a row's types, falling back to the first token."""
    tokens = _type_tokens_from_value(types)
    for token in tokens:
        if _FHWA_TOKEN_RE.match(token):
            return token
    return tokens[0] if tokens else ""


def _frame_time(file_start: Any, frame: Any) -> datetime | None:
    """Wall-clock time of a trajectory frame: file_start + frame / 25 fps."""
    if not isinstance(file_start, datetime) or frame is None:
        return None
    dt = file_start + timedelta(seconds=float(frame) / _FPS)
    return dt.replace(tzinfo=None) if dt.tzinfo is not None else dt


def _speed_time_cell(ws: Any, file_start: Any, frame: Any) -> WriteOnlyCell:
    """Excel datetime cell for speed entry/exit times, truncated to displayed seconds."""
    dt = _frame_time(file_start, frame)
    cell = WriteOnlyCell(ws, value=dt.replace(microsecond=0) if dt is not None else "")
    if dt is not None:
        cell.number_format = _SPEED_TIME_NUMBER_FORMAT
    return cell


def _interval_time_cell(ws: Any, interval: datetime) -> WriteOnlyCell:
    cell = WriteOnlyCell(ws, value=interval)
    cell.number_format = _TIME_NUMBER_FORMAT
    return cell


def _create_speed_sheet(wb: openpyxl.Workbook, sheet_number: int) -> Any:
    ws = wb.create_sheet(title="Speed" if sheet_number == 1 else f"Speed {sheet_number}")
    ws.freeze_panes = "A2"
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 12
    ws.column_dimensions["C"].width = 12
    ws.column_dimensions["D"].width = 10
    ws.column_dimensions["E"].width = 22
    ws.column_dimensions["F"].width = 22
    ws.column_dimensions["G"].width = 10
    # Header labels match the ALG report exactly (note the leading spaces on B-G).
    ws.append(_SPEED_HEADERS)
    return ws


# One row per trajectory for the latest run: object class, entry/exit, lane, frames, speed.
_SPEED_ROWS_SQL = text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    f"""
    SELECT
      d.capture_date,
      o.types,
      o.entry_name,
      o.exit_name,
      t.lane,
      t.start_frame,
      t.end_frame,
      {sql_coalesce_speed()} AS speed
    FROM dim_job_trans d
    JOIN tbl_job_trans t ON t.trans_id = d.trans_id
    JOIN dim_loc l ON l.loc_id = t.loc_id
    JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
    WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
      AND d.trans_type = 'source_file'
      AND d.source = 'trj'
      AND (
        :location_id IS NULL
        OR LOWER(COALESCE(l.loc_index, '')) = LOWER(:location_id)
      )
    ORDER BY d.capture_date NULLS LAST, t.start_frame NULLS LAST
    """
)


def build_trj_volume_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
    include_bikes: bool = False,
) -> tuple[str, bytes, str]:
    """Return (filename, content, media_type) for the latest run's volume totals (single .xlsx).

    Bikes are non-FHWA and excluded by default; pass include_bikes=True to fold
    bicycle counts into the movement totals.
    """
    with _open_run(project_code, location_id, run_trans_id) as (conn, run):
        analytics_rows_by_file = _trj_analytics_rows_for_run(
            conn,
            run["trans_id"],
            str(location_id or "").strip() or None,
        )
    combined_id = _combined_project_location(
        project_code,
        location_id,
        run.get("payload") or {},
        run.get("location_id"),
    )

    # Pivot all files of the run combined: (interval, movement) -> summed count.
    grid: dict[datetime, dict[str, int]] = {}
    present_movements: set[str] = set()
    for rows in analytics_rows_by_file.values():
        for row in rows:
            interval = _parse_interval(row.get("interval_start"))
            if interval is None:
                continue
            if not include_bikes and _row_is_bike(row.get("types")):
                continue
            movement = str(row.get("movement") or "").strip().upper()
            if not movement:
                continue
            present_movements.add(movement)
            slot = grid.setdefault(interval, {})
            slot[movement] = slot.get(movement, 0) + int(row.get("count_value") or 0)

    movements = _ordered_movements(present_movements)

    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet(title="Totals")
    ws.freeze_panes = "A3"
    ws.column_dimensions["A"].width = 22
    for column_index in range(2, len(movements) + 3):
        ws.column_dimensions[get_column_letter(column_index)].width = 12
    ws.append(["Project ID & Loc", combined_id])
    ws.append(["TIME", *movements, "Total"])

    column_totals = {m: 0 for m in movements}
    grand_total = 0
    for interval in _continuous_intervals(set(grid)):
        counts = grid.get(interval, {})
        row_vals = [int(counts.get(m, 0)) for m in movements]
        row_total = sum(row_vals)
        for movement, value in zip(movements, row_vals):
            column_totals[movement] += value
        grand_total += row_total
        ws.append([_interval_time_cell(ws, interval), *row_vals, row_total])
    ws.append(["Total", *[column_totals[m] for m in movements], grand_total])

    bio = io.BytesIO()
    wb.save(bio)
    filename = f"{combined_id} Volume.xlsx"
    return filename, bio.getvalue(), _XLSX_MEDIA_TYPE


def build_trj_modified_volume_report(
    *,
    project_code: str = "",
    location_id: str = "",
    location_ids: list[str] | None = None,
    run_trans_id: str | None = None,
    include_bikes: bool = False,
) -> tuple[str, bytes, str]:
    """Export every raw movement, applying saved ALG count/movement changes."""
    requested_locations = list(dict.fromkeys(
        str(value or "").strip() for value in (location_ids or []) if str(value or "").strip()
    ))
    if not requested_locations and str(location_id or "").strip():
        requested_locations = [str(location_id).strip()]

    def location_key(value: Any) -> str:
        text_value = str(value or "").strip()
        if text_value.isdigit():
            return str(int(text_value))
        return text_value.casefold()

    requested_by_key = {location_key(value): value for value in requested_locations}
    requested_keys = set(requested_by_key)
    query_location = requested_locations[0] if len(requested_locations) == 1 else ""
    if not requested_locations:
        query_location = str(location_id or "").strip()

    with _open_run(project_code, query_location, run_trans_id) as (conn, run):
        analytics_rows_by_file = _trj_analytics_rows_for_run(
            conn,
            run["trans_id"],
            query_location or None,
        )

    grids_by_location: dict[str, dict[datetime, dict[str, int]]] = {}
    location_values: dict[str, str] = {}
    for rows in analytics_rows_by_file.values():
        for row in rows:
            interval = _parse_interval(row.get("interval_start"))
            movement = str(row.get("movement") or "").strip().upper()
            if interval is None or not movement:
                continue
            raw_location = str(row.get("loc_index") or "").strip()
            key = location_key(raw_location or (requested_locations[0] if len(requested_locations) == 1 else ""))
            if requested_keys and key not in requested_keys:
                continue
            key = key or "__all__"
            location_values.setdefault(key, requested_by_key.get(key, raw_location))
            if not include_bikes and _row_is_bike(row.get("types")):
                continue
            grid = grids_by_location.setdefault(key, {})
            slot = grid.setdefault(interval, {})
            slot[movement] = slot.get(movement, 0) + int(row.get("count_value") or 0)

    # Apply the same 15-minute movement/count replacements used by the
    # MODIFIED analytics rows, while preserving all other raw movement columns.
    saved_locations = requested_locations or [value for value in location_values.values() if value]
    has_saved_report = False
    for location in saved_locations:
        key = location_key(location)
        saved = fetch_saved_alg_report_intervals(
            project_code=project_code,
            location_id=location,
            run_trans_id=run["trans_id"],
        )
        if not saved.get("found"):
            continue
        has_saved_report = True
        grid = grids_by_location.setdefault(key, {})
        for saved_interval in saved.get("intervals") or []:
            interval = _parse_interval(saved_interval.get("interval_start"))
            if interval is None:
                continue
            slot = grid.setdefault(interval, {})
            counts = saved_interval.get("movement_counts") or {}
            original_movements = saved_interval.get("original_trj_movements") or {}
            original_algorithm_counts = saved_interval.get("original_algorithm_counts") or {}
            for raw_movement, raw_count in counts.items():
                movement = str(raw_movement or "").strip().upper()
                if not movement:
                    continue
                modified_count = max(0, int(raw_count or 0))
                original_movement = str(original_movements.get(movement) or movement).strip().upper()
                if original_movement == movement:
                    slot[movement] = modified_count
                    continue

                source_count = max(0, int(slot.get(original_movement, 0) or 0))
                original_count = max(
                    0,
                    int(original_algorithm_counts.get(movement, modified_count) or 0),
                )
                removed_source_count = min(original_count, source_count)
                destination_count = max(0, int(slot.get(movement, 0) or 0))
                slot[original_movement] = source_count - removed_source_count + destination_count
                slot[movement] = modified_count

    if not has_saved_report:
        raise LookupError("No finished ALG report found for this project/location.")

    display_location = requested_locations[0] if len(requested_locations) == 1 else ""
    combined_id = _combined_project_location(
        project_code,
        display_location,
        run.get("payload") or {} if display_location else {},
        run.get("location_id") if display_location else None,
    )
    grid: dict[datetime, dict[str, int]] = {}
    present_movements: set[str] = set()
    for location_grid in grids_by_location.values():
        for interval, movement_counts in location_grid.items():
            slot = grid.setdefault(interval, {})
            for movement, count in movement_counts.items():
                present_movements.add(movement)
                slot[movement] = slot.get(movement, 0) + int(count or 0)

    movements = _ordered_movements(present_movements)
    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet(title="Totals")
    ws.freeze_panes = "A3"
    ws.column_dimensions["A"].width = 22
    for column_index in range(2, len(movements) + 3):
        ws.column_dimensions[get_column_letter(column_index)].width = 12
    ws.append(["Project ID & Loc", combined_id])
    ws.append(["TIME", *movements, "Total"])

    column_totals = {movement: 0 for movement in movements}
    grand_total = 0
    for interval in _continuous_intervals(set(grid)):
        counts = grid.get(interval, {})
        values = [int(counts.get(movement, 0)) for movement in movements]
        row_total = sum(values)
        for movement, value in zip(movements, values):
            column_totals[movement] += value
        grand_total += row_total
        ws.append([_interval_time_cell(ws, interval), *values, row_total])
    ws.append(["Total", *[column_totals[movement] for movement in movements], grand_total])

    bio = io.BytesIO()
    wb.save(bio)
    filename = f"{combined_id} Volume.xlsx"
    return filename, bio.getvalue(), _XLSX_MEDIA_TYPE


def build_trj_class_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
    include_bikes: bool = False,
) -> tuple[str, bytes, str]:
    """Return (filename, content, media_type) for the FHWA class breakdown (multi-tab .xlsx).

    Bikes are non-FHWA and excluded by default; pass include_bikes=True to add a
    trailing "BIKE" column (before Total) on each movement sheet.
    """
    with _open_run(project_code, location_id, run_trans_id) as (conn, run):
        analytics_rows_by_file = _trj_analytics_rows_for_run(
            conn,
            run["trans_id"],
            str(location_id or "").strip() or None,
        )
    combined_id = _combined_project_location(
        project_code,
        location_id,
        run.get("payload") or {},
        run.get("location_id"),
    )

    # Pivot: movement -> interval -> {fhwa class number (or _BIKE_COLUMN) -> summed count}.
    grid: dict[str, dict[datetime, dict[Any, int]]] = {}
    present_movements: set[str] = set()
    all_intervals: set[datetime] = set()
    for rows in analytics_rows_by_file.values():
        for row in rows:
            interval = _parse_interval(row.get("interval_start"))
            if interval is None:
                continue
            movement = str(row.get("movement") or "").strip().upper()
            if not movement:
                continue
            classes = _fhwa_classes_from_types(row.get("types"))
            is_bike = include_bikes and _row_is_bike(row.get("types"))
            if not classes and not is_bike:
                continue
            count = int(row.get("count_value") or 0)
            present_movements.add(movement)
            all_intervals.add(interval)
            slot = grid.setdefault(movement, {}).setdefault(interval, {})
            for number in classes:
                slot[number] = slot.get(number, 0) + count
            if is_bike:
                slot[_BIKE_COLUMN] = slot.get(_BIKE_COLUMN, 0) + count

    movements = _ordered_movements(present_movements)
    intervals = _continuous_intervals(all_intervals)
    # Class column keys / headers, optionally with a trailing BIKE column.
    class_keys: list[Any] = [*_FHWA_CLASSES, _BIKE_COLUMN] if include_bikes else list(_FHWA_CLASSES)
    class_columns: list[str] = [*_FHWA_COLUMNS, _BIKE_COLUMN] if include_bikes else list(_FHWA_COLUMNS)

    wb = openpyxl.Workbook()
    wb.remove(wb.active)  # drop the default empty sheet

    def _write_time_row(ws, interval: datetime, values: list[int]) -> None:
        ws.append([interval, *values, sum(values)])
        ws.cell(row=ws.max_row, column=1).number_format = _TIME_NUMBER_FORMAT

    # One sheet per movement with its FHWA1..FHWA13 (and optional BIKE) breakdown.
    for movement in movements:
        ws = wb.create_sheet(title=movement[:31])
        ws.append(["Project ID & Loc", combined_id])
        ws.append(["TIME", *class_columns, "Total"])
        by_interval = grid.get(movement, {})
        for interval in intervals:
            counts = by_interval.get(interval, {})
            _write_time_row(ws, interval, [int(counts.get(n, 0)) for n in class_keys])

    # Final "Totals" sheet: movement pivot (count per movement = sum across classes).
    totals = wb.create_sheet(title="Totals")
    totals.append(["Project ID & Loc", combined_id])
    totals.append(["TIME", *movements, "Total"])
    for interval in intervals:
        _write_time_row(
            totals,
            interval,
            [sum(grid.get(m, {}).get(interval, {}).values()) for m in movements],
        )

    bio = io.BytesIO()
    wb.save(bio)
    filename = f"{combined_id} Class.xlsx"
    return filename, bio.getvalue(), _XLSX_MEDIA_TYPE


def build_trj_speed_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
    include_bikes: bool = False,
) -> tuple[str, bytes, str]:
    """Return (filename, content, media_type) for the per-trajectory speed listing (single .xlsx).

    One row per detected object: object class, entry/exit direction, lane, and speed
    come straight from the DB; entry/exit times are computed as file_start + frame/25fps,
    where file_start is the TRJ file's capture timestamp. Rows are streamed from a
    server-side cursor into a write-only workbook so Excel displays seconds on
    Entry Time and Exit Time.

    Bikes are non-FHWA and excluded by default; pass include_bikes=True to keep
    bicycle trajectories (object class "BIKE") in the listing.
    """
    wb = openpyxl.Workbook(write_only=True)
    sheet_number = 1
    rows_in_sheet = 0
    ws = _create_speed_sheet(wb, sheet_number)

    with _open_run(project_code, location_id, run_trans_id) as (conn, run):
        combined_id = _combined_project_location(
            project_code,
            location_id,
            run.get("payload") or {},
            run.get("location_id"),
        )
        result = conn.execution_options(stream_results=True).execute(
            _SPEED_ROWS_SQL,
            {
                "run_trans_id": run["trans_id"],
                "location_id": str(location_id or "").strip() or None,
            },
        )
        for capture_date, types, entry_name, exit_name, lane, start_frame, end_frame, speed in result:
            if not include_bikes and _row_is_bike(types):
                continue
            if rows_in_sheet >= _XLSX_MAX_ROWS - 1:
                sheet_number += 1
                rows_in_sheet = 0
                ws = _create_speed_sheet(wb, sheet_number)
            ws.append([
                _object_class(types),
                entry_name,
                exit_name,
                lane,
                _speed_time_cell(ws, capture_date, start_frame),
                _speed_time_cell(ws, capture_date, end_frame),
                "" if speed is None else float(speed),
            ])
            rows_in_sheet += 1

    bio = io.BytesIO()
    wb.save(bio)
    filename = f"{combined_id} Speed.xlsx"
    return filename, bio.getvalue(), _XLSX_MEDIA_TYPE
