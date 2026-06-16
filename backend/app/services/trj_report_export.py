"""Build ALG-style report exports for the latest TRJ ingest run (DB-only).

Both reports are sourced exclusively from the database by reusing the same run
resolution and analytics-row query the DB-Check validation uses (so the export
reflects the latest uploaded TRJ run with no client-side aggregation).

Volume — single CSV mirroring the visible "Totals" sheet of the ALG report:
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
"""
from __future__ import annotations

import csv
import io
import re
from datetime import datetime, timedelta
from typing import Any

import openpyxl

from app.db import get_engine
from app.services.alg_parity import floor_to_15_min, get_project_base
from app.services.trj_job_trans_validate import (
    _latest_trj_run,
    _trj_analytics_rows_for_run,
    _trj_run_by_trans_id,
)

_INTERVAL_STEP = timedelta(minutes=15)
_CSV_MEDIA_TYPE = "text/csv; charset=utf-8"
_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
# Excel date format used by the ALG report's TIME column.
_TIME_NUMBER_FORMAT = "mm/dd/yy hh:mm AM/PM"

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


def _combined_project_location(project_code: str, location_id: str, run_payload: dict) -> str:
    """Build the '25-360203-002'-style Project ID & Loc label."""
    extra = run_payload.get("extra_params") if isinstance(run_payload, dict) else None
    extra = extra if isinstance(extra, dict) else {}
    project_code = (project_code or extra.get("project_id") or "").strip()
    location_id = (location_id or extra.get("location_id") or "").strip()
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


def _resolve_run_rows(
    project_code: str, location_id: str, run_trans_id: str | None
) -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]]]:
    """Resolve the target run and its analytics rows, or raise LookupError."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")
    with engine.connect() as conn:
        run = _trj_run_by_trans_id(conn, run_trans_id=run_trans_id) if run_trans_id else None
        if not run:
            run = _latest_trj_run(conn, project_code=project_code, location_id=location_id)
        if not run:
            raise LookupError("No completed TRJ ingest run found for this project/location.")
        analytics_rows_by_file = _trj_analytics_rows_for_run(conn, run["trans_id"])
    return run, analytics_rows_by_file


def build_trj_volume_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
) -> tuple[str, bytes, str]:
    """Return (filename, content, media_type) for the latest run's volume totals (single CSV)."""
    run, analytics_rows_by_file = _resolve_run_rows(project_code, location_id, run_trans_id)
    combined_id = _combined_project_location(project_code, location_id, run.get("payload") or {})

    # Pivot all files of the run combined: (interval, movement) -> summed count.
    grid: dict[datetime, dict[str, int]] = {}
    present_movements: set[str] = set()
    for rows in analytics_rows_by_file.values():
        for row in rows:
            interval = _parse_interval(row.get("interval_start"))
            if interval is None:
                continue
            movement = str(row.get("movement") or "").strip().upper()
            if not movement:
                continue
            present_movements.add(movement)
            slot = grid.setdefault(interval, {})
            slot[movement] = slot.get(movement, 0) + int(row.get("count_value") or 0)

    movements = _ordered_movements(present_movements)

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["Project ID & Loc", combined_id])
    writer.writerow(["TIME", *movements, "Total"])

    column_totals = {m: 0 for m in movements}
    grand_total = 0
    for interval in _continuous_intervals(set(grid)):
        counts = grid.get(interval, {})
        row_vals = [int(counts.get(m, 0)) for m in movements]
        row_total = sum(row_vals)
        for movement, value in zip(movements, row_vals):
            column_totals[movement] += value
        grand_total += row_total
        writer.writerow([interval.strftime("%m/%d/%Y %H:%M"), *row_vals, row_total])
    writer.writerow(["Total", *[column_totals[m] for m in movements], grand_total])

    filename = f"{combined_id}_ALG Report - Volume.csv"
    return filename, out.getvalue().encode("utf-8-sig"), _CSV_MEDIA_TYPE


def build_trj_class_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
) -> tuple[str, bytes, str]:
    """Return (filename, content, media_type) for the FHWA class breakdown (multi-tab .xlsx)."""
    run, analytics_rows_by_file = _resolve_run_rows(project_code, location_id, run_trans_id)
    combined_id = _combined_project_location(project_code, location_id, run.get("payload") or {})

    # Pivot: movement -> interval -> {fhwa class number -> summed count}.
    grid: dict[str, dict[datetime, dict[int, int]]] = {}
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
            if not classes:
                continue
            count = int(row.get("count_value") or 0)
            present_movements.add(movement)
            all_intervals.add(interval)
            slot = grid.setdefault(movement, {}).setdefault(interval, {})
            for number in classes:
                slot[number] = slot.get(number, 0) + count

    movements = _ordered_movements(present_movements)
    intervals = _continuous_intervals(all_intervals)

    wb = openpyxl.Workbook()
    wb.remove(wb.active)  # drop the default empty sheet

    def _write_time_row(ws, interval: datetime, values: list[int]) -> None:
        ws.append([interval, *values, sum(values)])
        ws.cell(row=ws.max_row, column=1).number_format = _TIME_NUMBER_FORMAT

    # One sheet per movement with its FHWA1..FHWA13 breakdown.
    for movement in movements:
        ws = wb.create_sheet(title=movement[:31])
        ws.append(["Project ID & Loc", combined_id])
        ws.append(["TIME", *_FHWA_COLUMNS, "Total"])
        by_interval = grid.get(movement, {})
        for interval in intervals:
            counts = by_interval.get(interval, {})
            _write_time_row(ws, interval, [int(counts.get(n, 0)) for n in _FHWA_CLASSES])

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
    filename = f"{combined_id}_ALG Report - Class.xlsx"
    return filename, bio.getvalue(), _XLSX_MEDIA_TYPE
