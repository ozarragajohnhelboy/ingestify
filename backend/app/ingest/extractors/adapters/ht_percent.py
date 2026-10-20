"""Groups Printed count grid on an NDS turning-movement workbook.

The tab name varies (HT%, and others). The banner cell contains "Groups Printed"
(row 5 on the current template). Direction row (Northbound, …) sits above
Left / Thru / Rgt / Uturn / Peds. Northbound + Left is NL. Peds under
Northbound is NB and uses BT-PEDS, the same class as Data - Pedestrians
(Crosswalks). Other movements on this sheet have no vehicle class.
App. Total and Int. Total are rollups and are not stored.
Intervals outside the printed count windows are template padding.
"""

from __future__ import annotations

import re
from datetime import datetime, time
from typing import Any

from app.count_data.lookups import sync_obs_movement
from app.ingest.extractors.config_extractor import (
    _dec,
    _parse_time_only,
    _study_date_from_preamble,
)
from app.ingest.model.canonical import Observation, StudyMetadata
from app.ingest.numeric import is_whole_count
from app.ingest.readers import TableSheet
from app.ingest.source_provenance import stamp_source_cell

_APPROACHES = {
    "NORTHBOUND": "N",
    "SOUTHBOUND": "S",
    "EASTBOUND": "E",
    "WESTBOUND": "W",
    "NB": "N",
    "SB": "S",
    "EB": "E",
    "WB": "W",
}
_TURNS = {
    "LEFT": "L",
    "THRU": "T",
    "THROUGH": "T",
    "RGT": "R",
    "RIGHT": "R",
    "UTURN": "U",
    "U-TURN": "U",
    "U TURN": "U",
}
_PEDS = {"PEDS", "PED", "PEDESTRIAN", "PEDESTRIANS"}
_STOP_PREFIXES = ("GRAND TOTAL", "PEAK HOUR")


_DEDUPE_SUFFIX = re.compile(r"_\d+$")
_GROUPS_PRINTED = "GROUPS PRINTED"


def _text(value: Any) -> str:
    return str(value if value is not None else "").strip().upper()


def _turn_code(value: Any) -> str | None:
    # Repeated Left/Peds headers are stored as Left_1 after the sheet is read.
    text = _DEDUPE_SUFFIX.sub("", _text(value)).replace(".", "")
    if not text or "TOTAL" in text:
        return None
    if text in _PEDS:
        return "PED"
    return _TURNS.get(text)


def _is_turn_header(row: list[Any]) -> bool:
    return sum(1 for cell in row if _turn_code(cell)) >= 4


def _approaches(row: list[Any]) -> list[str | None]:
    filled: list[str | None] = []
    current: str | None = None
    for cell in row:
        approach = _APPROACHES.get(_text(cell))
        if approach:
            current = approach
        filled.append(current)
    return filled


def _movement(approach: str | None, turn: str | None) -> str | None:
    if not approach or not turn:
        return None
    return f"{approach}B" if turn == "PED" else f"{approach}{turn}"


def _clock(value: Any) -> time | None:
    # A study date is midnight; only real clock cells open a count window.
    if isinstance(value, datetime):
        return None
    return _parse_time_only(value)


def _count_windows(matrix: list[list[Any]]) -> list[tuple[time, time]]:
    windows: list[tuple[time, time]] = []
    for row in matrix[:8]:
        clocks = [t for cell in row if (t := _clock(cell))]
        windows.extend(
            (clocks[i], clocks[i + 1])
            for i in range(0, len(clocks) - 1, 2)
            if clocks[i] <= clocks[i + 1]
        )
    return windows


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def sheet_has_groups_printed(sheet: TableSheet) -> bool:
    """True when the banner says Groups Printed, whatever the worksheet is named."""
    for row in _sheet_matrix(sheet)[:12]:
        if any(_GROUPS_PRINTED in _text(cell) for cell in row):
            return True
    return False


def _stopped(row: list[Any]) -> bool:
    head = _text(row[0] if row else "")
    return any(head.startswith(prefix) for prefix in _STOP_PREFIXES)


def _is_total_row(row: list[Any]) -> bool:
    """Hourly Total / Total % rows on a GDOT Groups Printed sheet. Not intervals."""
    head = _text(row[0] if row else "").rstrip(":").strip()
    if not head or head.startswith("GRAND TOTAL"):
        return False
    return head in {"TOTAL", "TOTALS"} or head.startswith("TOTAL ") or head.startswith("TOTAL%")


def extract_ht_percent_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None = None,
) -> tuple[list[Observation], list[str]]:
    """15-minute Groups Printed counts. Null cells and aggregate columns are omitted."""
    del project_hint
    matrix = _sheet_matrix(sheet)
    study_date = _study_date_from_preamble(sheet)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return [], [f"Sheet '{sheet.name}': Groups Printed layout found but no study date"]
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)

    windows = _count_windows(matrix)
    observations: list[Observation] = []
    idx = 1
    while idx < len(matrix):
        if _stopped(matrix[idx]):
            break
        if not _is_turn_header(matrix[idx]):
            idx += 1
            continue
        directions = _approaches(matrix[idx - 1])
        columns = [
            (col, movement, _DEDUPE_SUFFIX.sub("", _text(cell)))
            for col, cell in enumerate(matrix[idx])
            if (movement := _movement(directions[col] if col < len(directions) else None, _turn_code(cell)))
        ]
        idx += 1
        while idx < len(matrix) and not _is_turn_header(matrix[idx]):
            row = matrix[idx]
            if _stopped(row):
                return observations, []
            # GDOT prints an hourly Total between 15-minute rows. Skip it and
            # keep reading the next hour. Grand Total still ends the sheet.
            if _is_total_row(row):
                idx += 1
                continue
            clock = _parse_time_only(row[0] if row else None)
            idx += 1
            if clock is None or not _in_window(clock, windows):
                continue
            # Hours outside a count period keep pedestrian zeros and blank turns.
            turns = [col for col, movement, _label in columns if movement not in {"NB", "SB", "EB", "WB"}]
            if not any(is_whole_count(_dec(row[col] if col < len(row) else None)) for col in turns):
                continue
            ts = datetime.combine(study_date, clock)
            for col, movement, label in columns:
                raw = row[col] if col < len(row) else None
                value = _dec(raw)
                if not is_whole_count(value) or value < 0:
                    continue
                ped = movement in {"NB", "SB", "EB", "WB"}
                obs = Observation(
                    obs_timestamp=ts,
                    metric="Pedestrian Count" if ped else "Volume Count",
                    value=value,
                    movement=movement,
                    vehicle_class="BT-PEDS" if ped else None,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
                sync_obs_movement(obs)
                stamp_source_cell(obs, source_row=idx, source_column=label)
                observations.append(obs)
    return observations, []


def _in_window(clock: time, windows: list[tuple[time, time]]) -> bool:
    if not windows:
        return True
    return any(start <= clock <= end for start, end in windows)
