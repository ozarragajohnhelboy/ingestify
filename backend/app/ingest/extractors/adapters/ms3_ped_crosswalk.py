"""MS3 pedestrian crosswalk deliverables: NORTHBOUND/SOUTHBOUND/EASTBOUND/WESTBOUND grid.

Typical workbook layout (``Students by 5 min`` tab):
- Title ``PEDESTRIAN* CROSSWALK COUNTS`` with location / date preamble
- Direction row: NORTHBOUND | SOUTHBOUND | EASTBOUND | WESTBOUND
- Crosswalk row: NORTHERN CROSSWALK | SOUTHERN CROSSWALK | …
- 5-minute interval rows ``HH:MM - HH:MM`` with counts per direction
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from app.count_data.lookups import sync_obs_movement
from app.ingest.extractors.adapters.cod_form_utils import (
    matrix_contains_text,
    norm_cell,
    study_date_from_matrix,
)
from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code

_DIRECTION_LABELS = {
    "northbound": "NB",
    "southbound": "SB",
    "eastbound": "EB",
    "westbound": "WB",
}
_CROSSWALK_MARKERS = (
    "northern crosswalk",
    "southern crosswalk",
    "eastern crosswalk",
    "western crosswalk",
)
_INTERVAL_RE = re.compile(r"^(\d{1,2}:\d{2}(?::\d{2})?)\s*-\s*\d{1,2}:\d{2}", re.I)
_STOP_ROW_PREFIXES = (
    "VOLUME STATS",
    "TOTAL:",
    "TOTAL",
    "PEAK HOUR",
    "AM HOURLY",
    "NOON HOURLY",
    "PM HOURLY",
    "(1) PEAK",
    "(2) NOON",
    "(3) PM",
)


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _norm_upper(value: Any) -> str:
    return str(value if value is not None else "").strip().upper()


def _direction_token(cell: Any) -> str | None:
    key = norm_cell(cell)
    if key in _DIRECTION_LABELS:
        return _DIRECTION_LABELS[key]
    if key in {"nb", "sb", "eb", "wb"}:
        return key.upper()
    return None


def _is_direction_row(row: list[Any]) -> bool:
    hits = sum(1 for cell in row if _direction_token(cell) in {"NB", "SB", "EB", "WB"})
    return hits >= 2


def _is_crosswalk_row(row: list[Any]) -> bool:
    text = " ".join(norm_cell(cell) for cell in row)
    return sum(marker in text for marker in _CROSSWALK_MARKERS) >= 2


def _is_stop_row(row: list[Any]) -> bool:
    first = _norm_upper(row[0] if row else "")
    if not first:
        return False
    return any(first.startswith(prefix) for prefix in _STOP_ROW_PREFIXES)


def _parse_interval_start(raw: Any) -> time | None:
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    match = _INTERVAL_RE.match(text)
    if match:
        return _parse_time_only(match.group(1))
    return _parse_time_only(raw)


def _crosswalk_row_after(matrix: list[list[Any]], direction_idx: int) -> tuple[list[Any] | None, int]:
    """Return crosswalk header row and the index data should start after."""
    for look in range(1, 4):
        candidate_idx = direction_idx + look
        if candidate_idx >= len(matrix):
            break
        candidate = matrix[candidate_idx]
        if _is_crosswalk_row(candidate):
            return candidate, candidate_idx + 1
    return None, direction_idx + 1


def _column_map(direction_row: list[Any], crosswalk_row: list[Any] | None) -> list[tuple[int, str, str | None]]:
    """Return (col_index, movement, segment) for each direction count column."""
    width = max(len(direction_row), len(crosswalk_row or []))
    mapped: list[tuple[int, str, str | None]] = []
    for idx in range(1, width):  # col 0 is interval label
        direction = direction_row[idx] if idx < len(direction_row) else None
        movement = _direction_token(direction)
        if movement not in {"NB", "SB", "EB", "WB"}:
            continue
        segment = None
        if crosswalk_row and idx < len(crosswalk_row):
            label = str(crosswalk_row[idx] or "").strip()
            if label and norm_cell(label) not in {"", "col", "col_1"}:
                segment = label
        mapped.append((idx, movement, segment))
    return mapped


def _study_date_from_matrix(matrix: list[list[Any]], sheet: TableSheet) -> date | None:
    from app.ingest.extractors.config_extractor import _study_date_from_preamble

    from_preamble = _study_date_from_preamble(sheet)
    if from_preamble:
        return from_preamble
    found = study_date_from_matrix(matrix)
    if found:
        return found
    for row in matrix[:20]:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971:
                return parsed.date()
    return None


def sheet_has_ms3_crosswalk_layout(sheet: TableSheet) -> bool:
    matrix = _sheet_matrix(sheet)
    if not matrix_contains_text(matrix, "crosswalk counts"):
        return False
    for idx, row in enumerate(matrix):
        if not _is_direction_row(row):
            continue
        crosswalk_row, _ = _crosswalk_row_after(matrix, idx)
        # NDS bike/ped workbooks also pair "CROSSWALK COUNTS" with an NB/SB/EB/WB row;
        # only the MS3 layout names the crosswalks themselves.
        if crosswalk_row is None:
            continue
        if _column_map(row, crosswalk_row):
            return True
    return False


def extract_ms3_crosswalk_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
) -> tuple[list[Observation], list[str]]:
    if not sheet_has_ms3_crosswalk_layout(sheet):
        return [], []

    matrix = _sheet_matrix(sheet)
    study_date = _study_date_from_matrix(matrix, sheet)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return [], [f"Sheet '{sheet.name}': crosswalk layout found but no resolvable study date"]

    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)

    observations: list[Observation] = []
    warnings: list[str] = []

    idx = 0
    while idx < len(matrix):
        row = matrix[idx]
        if not _is_direction_row(row):
            idx += 1
            continue

        crosswalk_row, data_idx = _crosswalk_row_after(matrix, idx)
        col_map = _column_map(row, crosswalk_row)
        if not col_map:
            idx += 1
            continue

        while data_idx < len(matrix):
            data_row = matrix[data_idx]
            if _is_direction_row(data_row):
                break
            if _is_stop_row(data_row):
                break

            cells_row = list(data_row or [])
            t = _parse_interval_start(cells_row[0] if cells_row else None)
            if t is None:
                data_idx += 1
                continue

            ts = datetime.combine(study_date, t)
            for col_idx, movement, segment in col_map:
                raw = cells_row[col_idx] if col_idx < len(cells_row) else None
                value = _dec(raw)
                if not is_present_obs_value(value):
                    continue
                if value is not None and value < 0:
                    continue
                obs = Observation(
                    obs_timestamp=ts,
                    metric="Pedestrian Count",
                    value=value,
                    movement=movement,
                    direction=movement,
                    vehicle_class="BT-PEDS",
                    segment=segment,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
                sync_obs_movement(obs)
                observations.append(obs)
            data_idx += 1
        idx = data_idx

    return observations, warnings


class Ms3PedCrosswalkAdapter:
    """MS3 school-zone pedestrian crosswalk counts (Students by 5 min layout)."""

    id = "ms3_ped_crosswalk"
    deliverable_type = "Bikes and Peds"
    priority = 88
    min_confidence = 0.55

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        hits = sum(1 for sheet in workbook.sheets if sheet_has_ms3_crosswalk_layout(sheet))
        if hits == 0:
            return 0.0
        return 0.85 if hits >= 1 else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint),
            source_file=source_file,
            interval_min=5,
        )
        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            sheet_obs, sheet_warnings = extract_ms3_crosswalk_sheet(
                sheet,
                meta=meta,
                source_file=source_file,
            )
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)
            warnings.extend(sheet_warnings)

        if not observations:
            raise ValueError(f"{self.id}: no observations produced for {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format="excel",
            extractor_id=self.id,
            warnings=warnings,
        )
