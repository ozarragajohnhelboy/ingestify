"""Finished ALG Excel for All Flow: matched movements, combined counts only.

Volume and Class follow the ALG report workbooks, minus the review columns.
The saved deliverable count is the one that was finished (manual when accepted,
algorithm otherwise), so Algorithm Counts / Manual Counts / Difference /
Percentage are not written.
"""

from __future__ import annotations

import io
from datetime import datetime
from typing import Any

import openpyxl
from openpyxl.utils import get_column_letter

from app.bt.bt_parse import floor_to_15_min, normalize_interval_datetime, parse_raw_datetime
from app.trj.alg_class_counts import FHWA_CLASS_KEYS
from app.trj.trj_export import (
    _combined_project_location,
    _continuous_intervals,
    _ordered_movements,
    _parse_interval,
    _TIME_NUMBER_FORMAT,
    _XLSX_MEDIA_TYPE,
)
from app.trj.trj_validate import fetch_saved_alg_report_intervals


def _project_label(project_code: str, location_id: str) -> str:
    return _combined_project_location(project_code, location_id, {}, location_id)


def _load_saved_alg(project_code: str, location_id: str, run_trans_id: str | None) -> dict[str, Any]:
    saved = fetch_saved_alg_report_intervals(
        project_code=project_code,
        location_id=location_id,
        run_trans_id=run_trans_id,
    )
    if not saved.get("found"):
        raise LookupError("No finished ALG report found for this project/location.")
    return saved


def _edit_moment(label: Any) -> datetime | None:
    parsed = parse_raw_datetime(str(label or ""))
    if parsed is None:
        return _parse_interval(label)
    return floor_to_15_min(normalize_interval_datetime(parsed))


def _count_value(raw: Any) -> int | None:
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value >= 0 else None


def _apply_count_edits(
    volume_grid: dict[datetime, dict[str, int]],
    class_grid: dict[str, dict[datetime, dict[str, int]]],
    edits: list[dict[str, Any]] | None,
) -> None:
    """Replace finished ALG counts with All Flow hand-edited values. Columns stay."""
    if not edits:
        return
    volume_present = {movement for slot in volume_grid.values() for movement in slot}
    class_present = set(class_grid)
    volume_times = set(_continuous_intervals(set(volume_grid))) if volume_grid else set()
    class_times: set[datetime] = set()
    if class_grid:
        class_times = set(
            _continuous_intervals({slot for by_time in class_grid.values() for slot in by_time})
        )
    for edit in edits:
        moment = _edit_moment(edit.get("interval"))
        movement = str(edit.get("movement") or "").strip().upper()
        value = _count_value(edit.get("value"))
        if moment is None or not movement or value is None:
            continue
        class_key = str(edit.get("class_key") or "").strip().upper()
        if class_key:
            if class_key not in FHWA_CLASS_KEYS or movement not in class_present or moment not in class_times:
                continue
            class_grid.setdefault(movement, {}).setdefault(moment, {})[class_key] = value
            continue
        if movement not in volume_present or moment not in volume_times:
            continue
        volume_grid.setdefault(moment, {})[movement] = value


def _volume_grid(intervals: list[dict[str, Any]]) -> tuple[dict[datetime, dict[str, int]], set[str]]:
    """(interval -> matched movement -> combined count, movements present)."""
    grid: dict[datetime, dict[str, int]] = {}
    present: set[str] = set()
    for item in intervals:
        interval = _parse_interval(item.get("interval_start"))
        if interval is None:
            continue
        slot = grid.setdefault(interval, {})
        for raw_movement, raw_count in (item.get("movement_counts") or {}).items():
            movement = str(raw_movement or "").strip().upper()
            if not movement:
                continue
            present.add(movement)
            slot[movement] = slot.get(movement, 0) + int(raw_count or 0)
    return grid, present


def _class_grid(class_intervals: list[dict[str, Any]]) -> tuple[dict[str, dict[datetime, dict[str, int]]], set[str]]:
    """(movement -> interval -> FHWA key -> combined count, movements present)."""
    grid: dict[str, dict[datetime, dict[str, int]]] = {}
    present: set[str] = set()
    for item in class_intervals:
        interval = _parse_interval(item.get("interval_start"))
        movement = str(item.get("movement") or "").strip().upper()
        if interval is None or not movement:
            continue
        present.add(movement)
        slot = grid.setdefault(movement, {}).setdefault(interval, {})
        for raw_key, raw_count in (item.get("class_counts") or {}).items():
            class_key = str(raw_key or "").strip().upper()
            if class_key not in FHWA_CLASS_KEYS:
                continue
            slot[class_key] = slot.get(class_key, 0) + int(raw_count or 0)
    return grid, present


def _style_header_sheet(ws: Any, column_count: int) -> None:
    ws.freeze_panes = "A3"
    ws.column_dimensions["A"].width = 22
    for column_index in range(2, column_count + 1):
        ws.column_dimensions[get_column_letter(column_index)].width = 12


def _append_time_row(ws: Any, interval: datetime, values: list[int]) -> None:
    ws.append([interval, *values])
    ws.cell(row=ws.max_row, column=1).number_format = _TIME_NUMBER_FORMAT


def _write_volume_sheet(ws: Any, combined_id: str, movements: list[str], grid: dict[datetime, dict[str, int]]) -> None:
    _style_header_sheet(ws, len(movements) + 1)
    ws.append(["Project ID & Loc", combined_id])
    ws.append(["TIME", *movements])
    column_totals = {movement: 0 for movement in movements}
    for interval in _continuous_intervals(set(grid)):
        counts = grid.get(interval, {})
        values = [int(counts.get(movement, 0)) for movement in movements]
        for movement, value in zip(movements, values):
            column_totals[movement] += value
        _append_time_row(ws, interval, values)
    ws.append(["Total", *[column_totals[movement] for movement in movements]])


def _write_class_movement_sheet(
    ws: Any,
    combined_id: str,
    by_interval: dict[datetime, dict[str, int]],
    intervals: list[datetime],
) -> None:
    _style_header_sheet(ws, len(FHWA_CLASS_KEYS) + 2)
    ws.append(["Project ID & Loc", combined_id])
    ws.append(["TIME", *FHWA_CLASS_KEYS, "Total"])
    for interval in intervals:
        counts = by_interval.get(interval, {})
        values = [int(counts.get(key, 0)) for key in FHWA_CLASS_KEYS]
        _append_time_row(ws, interval, [*values, sum(values)])


def _write_class_totals_sheet(
    ws: Any,
    combined_id: str,
    movements: list[str],
    volume_grid: dict[datetime, dict[str, int]],
    class_grid: dict[str, dict[datetime, dict[str, int]]],
    intervals: list[datetime],
) -> None:
    _style_header_sheet(ws, len(movements) + 1)
    ws.append(["Project ID & Loc", combined_id])
    ws.append(["TIME", *movements])
    column_totals = {movement: 0 for movement in movements}
    for interval in intervals:
        values = []
        for movement in movements:
            volume_count = volume_grid.get(interval, {}).get(movement)
            if volume_count is not None:
                value = int(volume_count)
            else:
                value = sum((class_grid.get(movement, {}).get(interval, {}) or {}).values())
            values.append(value)
            column_totals[movement] += value
        _append_time_row(ws, interval, values)
    ws.append(["Total", *[column_totals[movement] for movement in movements]])


def _save_workbook(wb: openpyxl.Workbook) -> bytes:
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def build_alg_volume_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
    include_bikes: bool = False,
    edits: list[dict[str, Any]] | None = None,
) -> tuple[str, bytes, str]:
    """Matched-movement volume workbook from the finished ALG report."""
    del include_bikes
    saved = _load_saved_alg(project_code, location_id, run_trans_id)
    grid, present = _volume_grid(saved.get("intervals") or [])
    _apply_count_edits(grid, {}, edits)
    movements = _ordered_movements(present)
    if not movements:
        raise LookupError("Finished ALG report has no matched movements to export.")
    combined_id = _project_label(project_code, location_id)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Totals"
    _write_volume_sheet(ws, combined_id, movements, grid)
    filename = f"{combined_id} Volume.xlsx"
    return filename, _save_workbook(wb), _XLSX_MEDIA_TYPE


def build_alg_class_report(
    *,
    project_code: str = "",
    location_id: str = "",
    run_trans_id: str | None = None,
    include_bikes: bool = False,
    edits: list[dict[str, Any]] | None = None,
) -> tuple[str, bytes, str]:
    """Direction sheets plus Totals, using finished class counts of the matched movements."""
    del include_bikes
    saved = _load_saved_alg(project_code, location_id, run_trans_id)
    class_grid, class_present = _class_grid(saved.get("class_intervals") or [])
    volume_grid, volume_present = _volume_grid(saved.get("intervals") or [])
    _apply_count_edits(volume_grid, class_grid, edits)
    movements = _ordered_movements(volume_present | class_present)
    if not class_present:
        raise LookupError("No finished ALG class report found for this project/location.")
    combined_id = _project_label(project_code, location_id)
    intervals = _continuous_intervals(set(volume_grid) | {slot for by_time in class_grid.values() for slot in by_time})
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for movement in movements:
        ws = wb.create_sheet(title=movement[:31])
        _write_class_movement_sheet(ws, combined_id, class_grid.get(movement, {}), intervals)
    totals = wb.create_sheet(title="Totals")
    _write_class_totals_sheet(totals, combined_id, movements, volume_grid, class_grid, intervals)
    filename = f"{combined_id} Class.xlsx"
    return filename, _save_workbook(wb), _XLSX_MEDIA_TYPE
