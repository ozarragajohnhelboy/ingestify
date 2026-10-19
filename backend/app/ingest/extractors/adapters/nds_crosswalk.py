"""NDS ALG ped / crosswalk-bike sheets: NORTH LEG + EB/WB column layout.

These sheets live in the same workbook as standard NL/NT TMC tabs, so the
workbook matches `nds_tmc`. Extraction is invoked as a per-sheet fallback when
the wide TMC layout does not produce observations.

The reader renames repeated direction headers (EB, EB_1, NB_2). Those suffixes
are the same bound. Extra legs (EAST LEG 2, NORTH LEG 3, …) keep their own
movement (E2NB, N3EB) so a later leg is not collapsed into the first one.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Any

from app.count_data.lookups import sync_obs_movement
from app.ingest.extractors.config_extractor import (
    _dec,
    _parse_time_only,
    _parse_ts,
    _study_date_from_preamble,
)
from app.ingest.model.canonical import Observation, StudyMetadata
from app.ingest.numeric import is_whole_count
from app.ingest.readers import TableSheet
from app.ingest.source_provenance import stamp_source_cell
from app.services.vehicle_type_constants import vehicle_type_code_from_worksheet

_LEG_DIR_TO_PED = {
    ("NORTH", "EB"): "NEB",
    ("NORTH", "WB"): "NWB",
    ("SOUTH", "EB"): "SEB",
    ("SOUTH", "WB"): "SWB",
    ("EAST", "NB"): "ENB",
    ("EAST", "SB"): "ESB",
    ("WEST", "NB"): "WNB",
    ("WEST", "SB"): "WSB",
}
_DIR_TOKENS = {"EB", "WB", "NB", "SB"}
_STOP_ROW_PREFIXES = (
    "TOTAL VOLUMES",
    "APPROACH %",
    "PEAK HR",
    "HEADERS",
)
_LEG_RE = re.compile(r"^(NORTH|SOUTH|EAST|WEST)\s+LEG(?:\s+(\d+))?$", re.I)
_SCRAMBLE_RE = re.compile(r"^SCRAMBLE", re.I)
# Reader dedupes repeated headers: EB, EB_1, NB_2 are the same bound.
_READER_DUP_SUFFIX = re.compile(r"_\d+$")


def _cells(row: list[Any]) -> list[str]:
    return [str(c if c is not None else "").strip() for c in row]


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _norm_upper(value: Any) -> str:
    return str(value if value is not None else "").strip().upper()


def _is_leg_header_row(row: list[Any]) -> bool:
    cells = _cells(row)
    leg_hits = sum(1 for c in cells if _LEG_RE.match(c) or _SCRAMBLE_RE.match(c))
    return leg_hits >= 2


def _direction_token(value: Any) -> str | None:
    """EB / WB / NB / SB, including reader-renamed duplicates (NB_2 → NB)."""
    text = _READER_DUP_SUFFIX.sub("", _norm_upper(value))
    if text in _DIR_TOKENS:
        return text
    return None


def _is_dir_header_row(row: list[Any]) -> bool:
    return sum(1 for cell in row if _direction_token(cell)) >= 4


def _is_stop_row(row: list[Any]) -> bool:
    first = _norm_upper(row[0] if row else "")
    return any(first.startswith(prefix) for prefix in _STOP_ROW_PREFIXES)


def _leg_base(label: str) -> tuple[str | None, str | None]:
    """Return (cardinal, optional leg number) for a NORTH LEG / NORTH LEG 2 label."""
    text = str(label or "").strip()
    match = _LEG_RE.match(text)
    if match:
        return match.group(1).upper(), match.group(2)
    if _SCRAMBLE_RE.match(text):
        return "SCRAMBLE", text
    return None, None


def _movement_for(leg_label: str, direction: str) -> tuple[str | None, str | None]:
    """Return (movement_code, segment) for a leg column + EB/WB/NB/SB.

    EAST LEG + NB is ENB. EAST LEG 2 + NB is E2NB, NORTH LEG 3 + EB is N3EB.
    The leg number scales with whatever ``LEG n`` column group is on the sheet.
    """
    cardinal, suffix = _leg_base(leg_label)
    direction_u = _direction_token(direction)
    if not cardinal or not direction_u:
        return None, None
    if cardinal == "SCRAMBLE":
        # Keep scramble crossings identifiable without inventing TMC codes.
        return f"SCRAMBLE-{direction_u}", str(suffix or leg_label).strip() or None
    if suffix:
        return f"{cardinal[0]}{suffix}{direction_u}", None
    code = _LEG_DIR_TO_PED.get((cardinal, direction_u))
    if not code:
        return None, None
    return code, None


def _forward_fill_legs(leg_row: list[Any]) -> list[str | None]:
    filled: list[str | None] = []
    last: str | None = None
    for cell in leg_row:
        text = str(cell if cell is not None else "").strip()
        if text and (_LEG_RE.match(text) or _SCRAMBLE_RE.match(text)):
            last = text
        filled.append(last)
    return filled


def _column_map(leg_row: list[Any], dir_row: list[Any]) -> list[tuple[int, str, str | None]]:
    """(col_index, movement, segment) for each EB/WB/NB/SB data column."""
    legs = _forward_fill_legs(leg_row)
    width = max(len(legs), len(dir_row))
    mapped: list[tuple[int, str, str | None]] = []
    for idx in range(1, width):  # col 0 is period/time
        leg = legs[idx] if idx < len(legs) else None
        direction = dir_row[idx] if idx < len(dir_row) else None
        if not leg:
            continue
        movement, segment = _movement_for(leg, direction)
        if not movement:
            continue
        mapped.append((idx, movement, segment))
    return mapped


def _study_date_from_matrix(matrix: list[list[Any]], sheet: TableSheet) -> date | None:
    from_preamble = _study_date_from_preamble(sheet)
    if from_preamble:
        return from_preamble
    for row in matrix[:40]:
        cells = list(row or [])
        for idx, cell in enumerate(cells):
            label = _norm_upper(cell).rstrip(":")
            if label != "DATE":
                continue
            for value in cells[idx + 1 :]:
                parsed = _parse_ts(value)
                if parsed is not None and parsed.year > 1971:
                    return parsed.date()
        for cell in cells:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971 and parsed.time() == time.min:
                return parsed.date()
    return None


def _metric_for_sheet(sheet_name: str) -> str:
    key = sheet_name.lower()
    if "bike" in key:
        return "Bike Count"
    if "scooter" in key:
        return "Scooter Count"
    if "other" in key:
        return "Other Count"
    return "Pedestrian Count"


def _vehicle_class_for_sheet(sheet_name: str) -> str | None:
    return vehicle_type_code_from_worksheet(sheet_name)


def sheet_has_nds_crosswalk_layout(sheet: TableSheet) -> bool:
    matrix = _sheet_matrix(sheet)
    for idx, row in enumerate(matrix):
        if not _is_leg_header_row(row):
            continue
        if idx + 1 < len(matrix) and _is_dir_header_row(matrix[idx + 1]):
            return True
    return False


def extract_nds_crosswalk_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None = None,
) -> tuple[list[Observation], list[str]]:
    """Extract interval counts from an NDS NORTH LEG / EB-WB ped or crosswalk sheet."""
    del project_hint  # reserved for future metadata fill; study date comes from sheet
    if not sheet_has_nds_crosswalk_layout(sheet):
        return [], []

    matrix = _sheet_matrix(sheet)
    study_date = _study_date_from_matrix(matrix, sheet)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return [], [f"Sheet '{sheet.name}': crosswalk layout found but no resolvable study date"]

    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)

    metric = _metric_for_sheet(sheet.name)
    vehicle_class = _vehicle_class_for_sheet(sheet.name)
    observations: list[Observation] = []
    warnings: list[str] = []

    idx = 0
    while idx < len(matrix):
        row = matrix[idx]
        if not _is_leg_header_row(row):
            idx += 1
            continue
        if idx + 1 >= len(matrix) or not _is_dir_header_row(matrix[idx + 1]):
            idx += 1
            continue

        dir_row = matrix[idx + 1]
        col_map = _column_map(row, dir_row)
        if not col_map:
            idx += 2
            continue

        data_idx = idx + 2
        while data_idx < len(matrix):
            data_row = matrix[data_idx]
            if _is_leg_header_row(data_row):
                break
            if _is_stop_row(data_row):
                break
            if _is_dir_header_row(data_row):
                data_idx += 1
                continue

            cells = list(data_row or [])
            t = _parse_time_only(cells[0] if cells else None)
            if t is None:
                data_idx += 1
                continue

            ts = datetime.combine(study_date, t)
            for col_idx, movement, segment in col_map:
                raw = cells[col_idx] if col_idx < len(cells) else None
                value = _dec(raw)
                # Null template cells are skipped. 0 and other integers are counts.
                if not is_whole_count(value) or value < 0:
                    continue
                obs = Observation(
                    obs_timestamp=ts,
                    metric=metric,
                    value=value,
                    movement=movement,
                    vehicle_class=vehicle_class,
                    segment=segment,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
                sync_obs_movement(obs)
                col_label = (
                    str(dir_row[col_idx] if col_idx < len(dir_row) else "").strip() or movement
                )
                stamp_source_cell(
                    obs,
                    source_row=data_idx + 1,
                    source_column=col_label,
                )
                observations.append(obs)
            data_idx += 1
        idx = data_idx

    return observations, warnings
