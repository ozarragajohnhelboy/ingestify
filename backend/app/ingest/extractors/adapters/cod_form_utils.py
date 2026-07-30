"""Shared helpers for CoD form-style deliverable workbooks (drone trip gen, gap study)."""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from app.bt.bt_parse import parse_location_index
from app.ingest.numeric import is_present_obs_value, parse_decimal
from app.ingest.extractors.config_extractor import _parse_time_only, _parse_ts

_LOCATION_BRACKET_RE = re.compile(r"\[(\d+)\]")
_TMC_MOVEMENT_HEADERS = frozenset(
    {
        # Compact TMC
        "NL", "NT", "NR", "NU", "SL", "ST", "SR", "SU",
        "EL", "ET", "ER", "EU", "WL", "WT", "WR", "WU",
        # Synchro-style
        "NBL", "NBT", "NBR", "NBU", "SBL", "SBT", "SBR", "SBU",
        "EBL", "EBT", "EBR", "EBU", "WBL", "WBT", "WBR", "WBU",
    }
)
_DIRECTION_LABELS = {
    "northbound": "NB",
    "southbound": "SB",
    "eastbound": "EB",
    "westbound": "WB",
    "nb": "NB",
    "sb": "SB",
    "eb": "EB",
    "wb": "WB",
}


def cells(row: list[Any]) -> list[str]:
    return [str(c or "").strip() for c in row]


def norm_cell(value: Any) -> str:
    return str(value or "").strip().lower()


def matrix_contains_text(matrix: list[list[Any]], needle: str) -> bool:
    key = needle.lower()
    for row in matrix:
        for cell in row:
            if key in norm_cell(cell):
                return True
    return False


def label_value(matrix: list[list[Any]], *labels: str) -> str | None:
    targets = {label.lower().rstrip(":") for label in labels}
    for row in matrix:
        row_cells = cells(row)
        if not row_cells:
            continue
        head = row_cells[0].lower().rstrip(":")
        if head not in targets:
            continue
        for value in row_cells[1:]:
            text = str(value or "").strip()
            if text:
                return text
    return None


def study_date_from_matrix(matrix: list[list[Any]]) -> date | None:
    raw = label_value(matrix, "date", "study date")
    if raw:
        parsed = _parse_ts(raw)
        if parsed is not None:
            return parsed.date()
    for row in matrix:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971:
                return parsed.date()
    return None


def location_index_from_filename(filename: str) -> str | None:
    """Infer a 3-digit location index from common deliverable filename patterns."""
    stem = Path(str(filename or "")).stem
    if not stem:
        return None

    bracket = _LOCATION_BRACKET_RE.search(stem)
    if bracket:
        return f"{int(bracket.group(1)):03d}"

    dash_matches = list(re.finditer(r"-\s*(\d{1,3})(?!\d)", stem))
    if dash_matches:
        return f"{int(dash_matches[-1].group(1)):03d}"

    tail = re.search(r"[_\s-]+(\d{1,3})$", stem)
    if tail:
        return f"{int(tail.group(1)):03d}"

    project_span = _project_code_span(stem)
    for match in re.finditer(r"(?<!\d)(\d{3})(?!\d)", stem):
        if project_span and project_span[0] <= match.start() < project_span[1]:
            continue
        return match.group(1)

    return None


def _project_code_span(stem: str) -> tuple[int, int] | None:
    match = re.search(r"\d{2}-\d{6}(?:-\d{1,4})?", stem)
    if not match:
        return None
    return match.span()


def parse_bracket_location_id(value: Any) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    match = _LOCATION_BRACKET_RE.search(text)
    if match:
        return f"{int(match.group(1)):03d}"
    return parse_location_index(text)


def approach_from_direction_label(value: Any) -> str | None:
    text = norm_cell(value)
    if not text:
        return None
    if text in _DIRECTION_LABELS:
        return _DIRECTION_LABELS[text]
    for label, code in _DIRECTION_LABELS.items():
        if len(label) > 2 and label in text:
            return code
    return None


def is_direction_row(row: list[Any]) -> bool:
    codes = {approach_from_direction_label(cell) for cell in row}
    codes.discard(None)
    return len(codes) >= 2


def is_in_out_row(row: list[Any]) -> bool:
    in_count = 0
    out_count = 0
    for cell in row:
        flow = flow_from_header(str(cell or ""))
        if flow == "IN":
            in_count += 1
        elif flow == "OUT":
            out_count += 1
    return in_count >= 2 and out_count >= 2


def is_tmc_movement_header_row(row: list[Any]) -> bool:
    tokens = {norm_cell(cell).upper() for cell in row if str(cell or "").strip()}
    return len(tokens & _TMC_MOVEMENT_HEADERS) >= 6


def flow_from_header(header: str) -> str | None:
    key = str(header or "").strip().upper()
    if key == "IN" or key.startswith("IN_"):
        return "IN"
    if key == "OUT" or key.startswith("OUT_"):
        return "OUT"
    return None


def timestamp_from_row(
    row: dict[str, str],
    *,
    time_col: str | None,
    study_date: date | None,
) -> datetime | None:
    if not time_col:
        return None
    raw = row.get(time_col, "")
    parsed = _parse_ts(raw)
    if parsed is not None:
        if parsed.time() != time.min or parsed.date() != date.min:
            if study_date is not None and parsed.date() == date.min:
                return datetime.combine(study_date, parsed.time())
            if study_date is not None and parsed.time() == time.min:
                return datetime.combine(study_date, time.min)
            return parsed.replace(tzinfo=None) if parsed.tzinfo else parsed
    time_only = _parse_time_only(raw)
    if time_only is not None and study_date is not None:
        return datetime.combine(study_date, time_only)
    return None


def timestamp_from_excel_fraction(value: Any, *, study_date: date) -> datetime | None:
    if isinstance(value, time):
        return datetime.combine(study_date, value)
    if isinstance(value, datetime):
        return value.replace(tzinfo=None) if value.tzinfo else value
    if isinstance(value, (int, float)):
        fraction = float(value)
        if 0 <= fraction < 1:
            seconds = int(round(fraction * 24 * 60 * 60))
            base = datetime.combine(study_date, time.min)
            return base + timedelta(seconds=seconds)
    text = str(value or "").strip()
    if not text:
        return None
    parsed = _parse_ts(text)
    if parsed is not None:
        if parsed.time() != time.min:
            return datetime.combine(study_date, parsed.time())
        return parsed
    time_only = _parse_time_only(text)
    if time_only is not None:
        return datetime.combine(study_date, time_only)
    return None


def decimal_value(raw: Any):
    return parse_decimal(raw)
