"""MetroCount TXT/PRN parsing and validation (pure — no database writes)."""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from functools import reduce
from math import gcd
from pathlib import Path
from typing import Any, Literal

from app.models.upload.records import UploadJobTrans
from app.metrocount.mc_records import mc_row_to_upload
from app.text_chars import decode_text_bytes

_KIND_CLASS = "class"
_KIND_VOLUME = "volume"
MC_DIM_JOB_TRANS_SOURCE = "mc"
MC_DIM_JOB_TRANS_TYPE = "source_file"
MC_DIM_JOB_TRANS_SOURCES = (MC_DIM_JOB_TRANS_SOURCE, "mc_txt", "mc_txt_api")
_OPPOSITE_MOVEMENT = {
    "NT": "ST",
    "ST": "NT",
    "ET": "WT",
    "WT": "ET",
}


def _movement(entry_name: str | None, exit_name: str | None) -> str | None:
    entry = str(entry_name or "").strip().upper()
    exit_ = str(exit_name or "").strip().upper()
    mapping = {
        ("N", "S"): "ST",
        ("S", "N"): "NT",
        ("E", "W"): "WT",
        ("W", "E"): "ET",
        ("N", "E"): "NL",
        ("S", "W"): "SL",
        ("E", "S"): "EL",
        ("W", "N"): "WL",
        ("N", "W"): "NR",
        ("S", "E"): "SR",
        ("E", "N"): "ER",
        ("W", "S"): "WR",
        ("N", "N"): "NU",
        ("S", "S"): "SU",
        ("E", "E"): "EU",
        ("W", "W"): "WU",
    }
    return mapping.get((entry, exit_))


# Inverse of the _movement mapping: movement code -> (entry_name, exit_name)
_MOVEMENT_TO_ENTRY_EXIT: dict[str, tuple[str, str]] = {
    "ST": ("N", "S"),
    "NT": ("S", "N"),
    "WT": ("E", "W"),
    "ET": ("W", "E"),
    "NL": ("N", "E"),
    "SL": ("S", "W"),
    "EL": ("E", "S"),
    "WL": ("W", "N"),
    "NR": ("N", "W"),
    "SR": ("S", "E"),
    "ER": ("E", "N"),
    "WR": ("W", "S"),
    "NU": ("N", "N"),
    "SU": ("S", "S"),
    "EU": ("E", "E"),
    "WU": ("W", "W"),
}


def _entry_exit_from_movement(
    movement: str | None, fallback_entry: str | None = None, fallback_exit: str | None = None
) -> tuple[str | None, str | None]:
    """Return (entry_name, exit_name) for a known movement code, or the fallbacks."""
    pair = _MOVEMENT_TO_ENTRY_EXIT.get(str(movement or "").strip().upper())
    if pair:
        return pair
    return fallback_entry, fallback_exit


_SITE_RE = re.compile(r"Site:\s*\[([^\]]+)\]\s*(.*)", re.IGNORECASE)
_INPUT_RE = re.compile(r"Input\s+([AB]):\s*\d+\s*-\s*(.*?)\s*-\s*Lane=\s*(\d+)", re.IGNORECASE)
_FILTER_RE = re.compile(r"Filter time:\s*(.+?)\s*=>\s*(.+?)\s*(?:\(\d+\))?\s*$", re.IGNORECASE)
_SURVEY_RE = re.compile(r"Survey Duration:\s*(.+?)\s+to\s+(.+?)\s*$", re.IGNORECASE)
_PROFILE_EVENTS_RE = re.compile(r"In profile:\s*Events\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*/\s*([0-9]+(?:\.[0-9]+)?)", re.IGNORECASE)
_DATA_ROW_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}),(\d{2}:\d{2}),\s*(-?\d+),\s*(-?\d+)\s*$")
_CLASS_DATA_ROW_RE = re.compile(r"^(\d{6})\s+(\d{4})\s+([12])\s+((?:-?\d+\s+){12}-?\d+)\s*$")
_CLASS_DATA_ROW_STRICT_RE = re.compile(r"^(\d{6})\s+(\d{4})\s+([12])\s+((?:-?\d{4}\s+){12}-?\d{4})\s*$")
_CLASS_HEADER_LINE_RE = re.compile(r"^\*CLASS\b(.*)$", re.IGNORECASE)
_CLASS_ROW_PREFIX_CANDIDATE_RE = re.compile(r"^(\S+)\s+(\S+)\s+([12])\b")
_VOLUME_ROW_PREFIX_CANDIDATE_RE = re.compile(r"^([^,\s]+)\s*,\s*([^,\s]+)\s*,")
_TWO_TUBE_ROW_RE = re.compile(r"^(\d{2})\s+(\d{2})\s+2\s+(\d{4})\s+(-?\d+)\s+(-?\d+)\s*$")
_TWO_TUBE_ROW_ZERO_RE = re.compile(r"^(\d{2})\s+(\d{2})\s+0\s+(\d{4})\s+(-?\d+)\s*$")
_TWO_TUBE_ROW_ONE_RE = re.compile(r"^(\d{2})\s+(\d{2})\s+1\s+(\d{4})\s+(-?\d+)\s*$")
_TWO_TUBE_DATA_ROW_RE = re.compile(
    r"^(\d{2})\s+(\d{2})\s+([012])\s+(\d{4})\s+(-?\d+)(?:\s+(-?\d+))?\s*$"
)
# Peek/PennDOT class PRN: 01 01 3 HHMM + 13 FHWA bins (lane code may be 0/1/3).
_CLASS_PRN_DATA_ROW_RE = re.compile(
    r"^(\d{2})\s+(\d{2})\s+(\d+)\s+(\d{4})\s+((?:-?\d+\s+){12}-?\d+)\s*$"
)
_CLASS_PRN_BIN_HEADER_RE = re.compile(
    r"^\d{2}\s+13\s+((?:0*\d{1,4}\s+){12}0*\d{1,4})\s*$"
)


def _is_integer_count_token(token: str | None) -> bool:
    return bool(re.fullmatch(r"-?\d+", str(token or "").strip()))


def _extract_class_header_tokens(non_empty_lines: list[str]) -> list[str] | None:
    for line in non_empty_lines:
        match = _CLASS_HEADER_LINE_RE.match(line.strip())
        if match:
            return [token for token in match.group(1).split() if token]
    return None


def _validate_class_header_tokens(tokens: list[str]) -> list[str]:
    errors: list[str] = []
    if len(tokens) != 13:
        errors.append(f"Class header must define 13 columns (01-13), found {len(tokens)}")
        return errors
    for token in tokens:
        cleaned = token.strip()
        if not cleaned:
            errors.append("Class header contains empty column label")
            continue
        if not re.fullmatch(r"\d+", cleaned):
            errors.append(f"Class header contains non-numeric value: {token}")
            continue
        if "." in cleaned:
            errors.append(f"Class header contains decimal value: {token}")
            continue
        try:
            value = int(cleaned)
        except ValueError:
            errors.append(f"Class header contains invalid value: {token}")
            continue
        if value < 1 or value > 13:
            errors.append(f"Class header values must be 01-13, found: {token}")
    return errors


def _valid_yymmdd_token(token: str) -> bool:
    if not re.fullmatch(r"\d{6}", token):
        return False
    try:
        datetime.strptime(token, "%y%m%d")
        return True
    except ValueError:
        return False


def _try_class_header_labels(tokens: list[str]) -> list[int] | None:
    if len(tokens) != 13:
        return None
    labels: list[int] = []
    for token in tokens:
        cleaned = token.strip()
        if not re.fullmatch(r"\d+", cleaned):
            return None
        value = int(cleaned)
        if value < 1 or value > 13:
            return None
        labels.append(value)
    return labels


def _extract_class_prn_header_tokens(non_empty_lines: list[str]) -> list[str] | None:
    """Return 13 FHWA labels from a Peek class PRN bin line (`02 13 0001 … 0013`)."""
    for line in non_empty_lines[:12]:
        match = _CLASS_PRN_BIN_HEADER_RE.match(line.strip())
        if not match:
            continue
        tokens = match.group(1).split()
        if len(tokens) == 13:
            return tokens
    return None


def _parse_class_prn_row_line(line: str) -> tuple[str, str, list[str]] | None:
    """Return (hhmm, lane_code, 13 count tokens) for a class PRN hourly row."""
    match = _CLASS_PRN_DATA_ROW_RE.match(line.strip())
    if not match:
        return None
    count_tokens = match.group(5).split()
    if len(count_tokens) != 13:
        return None
    return match.group(4), match.group(3), count_tokens


def _looks_like_class_prn(lines: list[str]) -> bool:
    sample = [line.strip() for line in lines[:30] if str(line or "").strip()]
    if _extract_class_prn_header_tokens(sample):
        return True
    return any(_parse_class_prn_row_line(line) for line in sample)


def _validate_class_row_datetime_tokens(date_token: str, time_token: str) -> str | None:
    if not re.fullmatch(r"\d{6}", date_token):
        return f"Invalid date token in class row: {date_token} (expected YYMMDD)"
    if not re.fullmatch(r"\d{4}", time_token):
        return f"Invalid time token in class row: {time_token} (expected HHMM)"
    if not _valid_yymmdd_token(date_token):
        return f"Invalid calendar date in class row: {date_token}"
    if time_token == "2400":
        return None
    try:
        hour = int(time_token[:2])
        minute = int(time_token[2:])
    except ValueError:
        return f"Invalid time token in class row: {time_token}"
    if minute != 0 or hour > 23:
        return f"Invalid time token in class row: {time_token} (hourly HH00 or 2400 only)"
    return None


def _detect_interval_minutes_from_timestamps(timestamps: list[datetime]) -> int:
    unique_sorted = sorted(
        {
            ts.replace(second=0, microsecond=0)
            for ts in timestamps
            if ts is not None
        }
    )
    if len(unique_sorted) < 2:
        return 60
    deltas: list[int] = []
    prev = unique_sorted[0]
    for ts in unique_sorted[1:]:
        delta_min = int((ts - prev).total_seconds() // 60)
        if delta_min > 0:
            deltas.append(delta_min)
        prev = ts
    if not deltas:
        return 60
    step = reduce(gcd, deltas)
    return max(1, step)


def _timestamp_aligns_to_interval(ts: datetime, interval_minutes: int) -> bool:
    total_minutes = ts.hour * 60 + ts.minute
    return total_minutes % max(1, interval_minutes) == 0


def _mc_interval_step_seconds(parsed: dict[str, Any], *, kind: str) -> int:
    if kind == _KIND_CLASS:
        return 3600
    if str(parsed.get("format") or "").lower() == "two_tube":
        interval_minutes = int(parsed.get("interval_minutes") or 60)
        return max(1, interval_minutes) * 60
    stored = parsed.get("interval_minutes")
    if stored:
        return max(1, int(stored)) * 60
    timestamps = [
        ts
        for row in parsed.get("rows") or []
        for ts in [_coerce_dt(row.get("interval_start"))]
        if ts is not None
    ]
    return _detect_interval_minutes_from_timestamps(timestamps) * 60


def _collect_mc_preupload_interval_order_errors(
    parsed: dict[str, Any],
    *,
    kind: str,
) -> list[str]:
    rows = list(parsed.get("rows") or [])
    if len(rows) < 2:
        return []

    step_seconds = _mc_interval_step_seconds(parsed, kind=kind)
    errors: list[str] = []

    ordered_timestamps = [
        ts
        for row in rows
        for ts in [_coerce_dt(row.get("interval_start"))]
        if ts is not None
    ]
    if len(ordered_timestamps) >= 2:
        prev_ordered_ts = ordered_timestamps[0]
        for ts in ordered_timestamps[1:]:
            if ts < prev_ordered_ts:
                errors.append(
                    "Intervals out of order: "
                    f"{_format_gap_clock_label(prev_ordered_ts, kind=kind)} -> "
                    f"{_format_gap_clock_label(ts, kind=kind)}"
                )
            prev_ordered_ts = ts

    unique_sorted_timestamps = sorted(
        {
            ts.replace(second=0, microsecond=0)
            for row in rows
            for ts in [_coerce_dt(row.get("interval_start"))]
            if ts is not None
        }
    )
    if len(unique_sorted_timestamps) < 2:
        return errors

    prev_ts = unique_sorted_timestamps[0]
    for ts in unique_sorted_timestamps[1:]:
        delta = int((ts - prev_ts).total_seconds())
        if delta > 0 and delta != step_seconds:
            errors.append(
                f"Interval sequence gap of {delta // 60}min (expected {step_seconds // 60}min): "
                f"{_format_gap_range_label(prev_ts, ts, kind=kind)}"
            )
        prev_ts = ts
    return errors


def _resolved_volume_movement(parsed: dict[str, Any]) -> str | None:
    if str(parsed.get("format") or "").lower() == "two_tube":
        return (
            parsed.get("lane_1_movement")
            or parsed.get("movement")
            or _movement_from_direction_token(parsed.get("direction_token"))
            or _movement_from_prn_site_label(parsed.get("site_label"))
        )
    return _movement_from_input_a(parsed.get("channel_a_desc"))


def _collect_mc_direction_mismatch_errors(
    parsed: dict[str, Any],
    *,
    original_filename: str | None,
) -> list[str]:
    file_movement = extract_mc_movement_from_filename(original_filename)
    if not file_movement:
        return []
    internal_movement = _resolved_volume_movement(parsed)
    if not internal_movement:
        return []
    if internal_movement != file_movement:
        return [
            "Filename direction "
            f"({file_movement}) conflicts with direction indicated in file ({internal_movement})"
        ]
    return []


def _collect_mc_preupload_class_header_errors(non_empty_lines: list[str]) -> list[str]:
    tokens = _extract_class_header_tokens(non_empty_lines)
    if tokens is None:
        return ["Class file missing *CLASS header line"]
    return _validate_class_header_tokens(tokens)


def _collect_mc_preupload_class_prn_header_errors(non_empty_lines: list[str]) -> list[str]:
    tokens = _extract_class_prn_header_tokens(non_empty_lines)
    if tokens is None:
        return ["Class PRN file missing 13-bin classification header"]
    return _validate_class_header_tokens(tokens)


def _collect_mc_preupload_class_format_errors(non_empty_lines: list[str]) -> list[str]:
    """Structural MetroCount class format markers (*BEGIN / *END)."""
    errors: list[str] = []
    if not any(line.startswith("*BEGIN") for line in non_empty_lines):
        errors.append("Class file must begin with *BEGIN")
    if not any(line.startswith("*END") for line in non_empty_lines):
        errors.append("Class file missing *END line")
    begin_line = next((line for line in non_empty_lines if line.startswith("*BEGIN")), None)
    end_line = next((line for line in non_empty_lines if line.startswith("*END")), None)
    if begin_line and end_line:
        begin_body = begin_line.replace("*BEGIN", "", 1).strip()
        end_body = end_line.replace("*END", "", 1).strip()
        if begin_body != end_body:
            errors.append("*END footer does not match *BEGIN header")
    return errors


def _collect_mc_preupload_volume_format_errors(
    non_empty_lines: list[str],
    *,
    is_two_tube: bool,
) -> list[str]:
    """Structural MetroCount volume format markers (Event List / Site / Input A for standard TXT)."""
    if is_two_tube:
        return []
    errors: list[str] = []
    lower_text = "\n".join(non_empty_lines).lower()
    if "event list report" not in lower_text:
        errors.append("Missing Event List Report header")
    # Required metadata rows — previously only checked in validate_mc_upload_file (post),
    # so batch pre-upload accepted files that later fail or ingest without Site (REG26).
    if not any(line.lower().startswith("site:") for line in non_empty_lines):
        errors.append("Missing Site header")
    if not any(line.lower().startswith("input a:") for line in non_empty_lines):
        errors.append("Missing Input A line")
    return errors


def _collect_mc_preupload_class_datetime_token_errors(non_empty_lines: list[str]) -> list[str]:
    errors: list[str] = []
    for line in non_empty_lines:
        if line.startswith("*"):
            continue
        match = _CLASS_ROW_PREFIX_CANDIDATE_RE.match(line)
        if not match:
            continue
        date_token = match.group(1)
        time_token = match.group(2)

        if date_token.startswith("-"):
            errors.append(f"Negative date token in class row: {date_token}")
        elif not re.fullmatch(r"\d{6}", date_token):
            errors.append(f"Invalid date token in class row: {date_token} (expected YYMMDD)")
        elif not _valid_yymmdd_token(date_token):
            errors.append(f"Invalid calendar date in class row: {date_token}")

        if time_token.startswith("-"):
            errors.append(f"Negative time token in class row: {time_token}")
            continue
        if not re.fullmatch(r"\d{4}", time_token):
            errors.append(f"Invalid time token in class row: {time_token} (expected HHMM)")
            continue
        if time_token != "2400":
            hour = int(time_token[:2])
            minute = int(time_token[2:])
            if hour > 23 or minute != 0:
                errors.append(
                    f"Invalid time token in class row: {time_token} (hourly HH00 or 2400 only)"
                )
    return errors


def _collect_mc_preupload_volume_datetime_token_errors(non_empty_lines: list[str]) -> list[str]:
    errors: list[str] = []
    for line in non_empty_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("*") or not stripped[0].isdigit():
            continue
        match = _VOLUME_ROW_PREFIX_CANDIDATE_RE.match(stripped)
        if not match:
            continue
        date_token = match.group(1)
        time_token = match.group(2)

        if date_token.startswith("-"):
            errors.append(f"Negative date token in volume row: {date_token}")
        elif not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_token):
            errors.append(f"Invalid date token in volume row: {date_token} (expected YYYY-MM-DD)")
        else:
            try:
                datetime.strptime(date_token, "%Y-%m-%d")
            except ValueError:
                errors.append(f"Invalid calendar date in volume row: {date_token}")

        if time_token.startswith("-"):
            errors.append(f"Negative time token in volume row: {time_token}")
            continue
        if not re.fullmatch(r"\d{2}:\d{2}", time_token):
            errors.append(f"Invalid time token in volume row: {time_token} (expected HH:MM)")
            continue
        if _parse_volume_dt(date_token, time_token) is None:
            errors.append(f"Invalid time token in volume row: {time_token}")
    return errors


def _collect_mc_preupload_two_tube_time_token_errors(non_empty_lines: list[str]) -> list[str]:
    errors: list[str] = []
    for line in non_empty_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("*"):
            continue
        parts = stripped.split()
        if len(parts) < 5:
            continue
        if (
            not re.fullmatch(r"\d{2}", parts[0])
            or not re.fullmatch(r"\d{2}", parts[1])
            or parts[2] not in {"0", "1", "2"}
        ):
            continue
        hhmm = parts[3]
        if hhmm.startswith("-"):
            errors.append(f"Negative time token in two-tube row: {hhmm}")
            continue
        if not re.fullmatch(r"\d{4}", hhmm):
            errors.append(f"Invalid time token in two-tube row: {hhmm} (expected HHMM)")
            continue
        if hhmm == "2400":
            continue
        hour = int(hhmm[:2])
        minute = int(hhmm[2:])
        if hour > 23 or minute > 59:
            errors.append(f"Invalid time token in two-tube row: {hhmm}")
    return errors


def _collect_mc_preupload_class_prn_time_token_errors(non_empty_lines: list[str]) -> list[str]:
    errors: list[str] = []
    for line in non_empty_lines:
        stripped = line.strip()
        parsed_row = _parse_class_prn_row_line(stripped)
        if not parsed_row:
            continue
        hhmm, _lane_code, count_tokens = parsed_row
        if hhmm.startswith("-"):
            errors.append(f"Negative time token in class PRN row: {hhmm}")
            continue
        datetime_error = _validate_class_row_datetime_tokens("250101", hhmm)
        if datetime_error:
            errors.append(datetime_error.replace("class row", "class PRN row"))
        for token in count_tokens:
            if not _is_integer_count_token(token):
                errors.append(f"Non-numeric class count in class PRN row: {stripped}")
                break
    return errors
_TWO_TUBE_HEADER_LINE1_RE = re.compile(r"\b\d{2}\s+\d{4}\s+\d{6}\s+2400\s+\d{6}\s+\d{4}\s+\d{2}\s+[12]\b")
_TWO_TUBE_HEADER_LINE1_ALT_RE = re.compile(r"\b\d{2}\s+0000\s+\d{6}\b")
_TWO_TUBE_HEADER_RANGE_RE = re.compile(
    r"\b(\d{4})\s+(\d{6})\s+(\d{4})\s+(\d{6})\s+(\d{4})\b"
)
_TWO_TUBE_HEADER_NUMERIC_SITE_RE = re.compile(r"^\d{8,9}\s+\d{8,9}\s+")
_TWO_TUBE_HEADER_LINE2_RE = re.compile(r"^(?:\d{4}\s+){4,}24000000\s*$")
_TWO_TUBE_HEADER_LINE2_ALT_RE = re.compile(r"^(?:\d{4}\s+){4,}\d{8}\s*$")
_TWO_TUBE_QUOTED_SITE_NAME_RE = re.compile(r"^'([^']*)'")
_TWO_TUBE_SITE_BOUND_RE = re.compile(r"\.([nesw]{2})\.", re.IGNORECASE)
_TWO_TUBE_TOWARD_MOVEMENT = {"N": "NT", "S": "ST", "E": "ET", "W": "WT"}
_PRN_SITE_BOUND_ABBREV = {
    "NB": "NT",
    "SB": "ST",
    "EB": "ET",
    "WB": "WT",
    "NT": "NT",
    "ST": "ST",
    "ET": "ET",
    "WT": "WT",
}
_EIGHT_DIGIT_TOKEN_RE = re.compile(r"\b([0-9]{8})\b")
_DT_FORMATS = ["%H:%M %A, %B %d, %Y", "%H:%M %A, %b %d, %Y"]


def _looks_like_two_tube_header(window: list[str]) -> bool:
    # Keep this loose: we only need enough structure to identify common PRN headers.
    sample = window[:6]
    has_first = any(
        _TWO_TUBE_HEADER_LINE1_RE.search(line)
        or _TWO_TUBE_HEADER_LINE1_ALT_RE.search(line)
        or _TWO_TUBE_HEADER_NUMERIC_SITE_RE.match(line)
        for line in sample
    )
    has_second = any(
        _TWO_TUBE_HEADER_LINE2_RE.match(line) or _TWO_TUBE_HEADER_LINE2_ALT_RE.match(line)
        for line in sample
    )
    return has_first and has_second


def _is_two_tube_data_row(line: str) -> bool:
    return _parse_two_tube_row_line(line) is not None


def _first_two_tube_data_line_index(lines: list[str]) -> int | None:
    """Index of the first PRN volume data row (five+ space-separated numeric fields)."""
    for idx, line in enumerate(lines):
        if _parse_two_tube_row_line(line.strip()):
            return idx
    return None


def _is_two_tube_volume_file(path: str | Path, *, parsed: dict[str, Any] | None = None) -> bool:
    """True when content matches MetroCount two-tube PRN/TXT volume layout."""
    if parsed and str(parsed.get("kind") or "").lower() == _KIND_CLASS:
        return False
    if parsed and str(parsed.get("format") or "").lower() == "class_prn":
        return False
    if parsed and str(parsed.get("format") or "").lower() == "two_tube":
        return True
    lines = [line.strip() for line in _read_lines(path) if line.strip()]
    if not lines:
        return False
    window = lines[:20]
    if _looks_like_class_prn(window) or _looks_like_class_prn(lines):
        return False
    if _looks_like_two_tube_header(window):
        return True
    return any(_is_two_tube_data_row(line) for line in window)


def _parse_two_tube_row_line(line: str) -> tuple[str, str, str] | None:
    match = _TWO_TUBE_DATA_ROW_RE.match(line.strip())
    if match:
        lane_mode = match.group(3)
        hhmm = match.group(4)
        lane_1 = match.group(5)
        if lane_mode == "2":
            lane_2 = match.group(6)
            if lane_2 is None:
                return None
        else:
            lane_2 = "0"
        return hhmm, lane_1, lane_2
    match = _TWO_TUBE_ROW_ONE_RE.match(line.strip())
    if match:
        return match.group(3), match.group(4), "0"
    match = _TWO_TUBE_ROW_RE.match(line.strip())
    if match:
        return match.group(3), match.group(4), match.group(5)
    match = _TWO_TUBE_ROW_ZERO_RE.match(line.strip())
    if match:
        return match.group(3), match.group(4), "0"
    return None


def _valid_mmddyy_token(token: str) -> bool:
    if not re.fullmatch(r"\d{6}", token):
        return False
    try:
        datetime.strptime(token, "%m%d%y")
        return True
    except ValueError:
        return False


def _two_tube_site_name_from_header_lines(header_lines_raw: list[str]) -> str | None:
    for line in header_lines_raw:
        match = _TWO_TUBE_QUOTED_SITE_NAME_RE.match(line.strip())
        if not match:
            continue
        name = match.group(1).strip()
        if name:
            return name
    return None


def _read_lines(path: str | Path) -> list[str]:
    raw_text = _read_text(path)
    return raw_text.splitlines() if raw_text is not None else []


def _read_text(path: str | Path) -> str | None:
    try:
        return decode_text_bytes(Path(path).read_bytes())
    except OSError:
        return None


def _parse_mc_datetime(value: str) -> datetime | None:
    value = value.strip().rstrip(",")
    for fmt in _DT_FORMATS:
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            pass
    return None


def _parse_volume_dt(date_str: str, time_str: str) -> datetime | None:
    if time_str == "24:00":
        try:
            base = datetime.strptime(date_str, "%Y-%m-%d")
        except ValueError:
            return None
        return (base + timedelta(days=1)).replace(tzinfo=timezone.utc)
    try:
        return datetime.strptime(f"{date_str} {time_str}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _parse_class_dt(yymmdd: str, hhmm: str) -> datetime | None:
    if hhmm == "2400":
        try:
            base = datetime.strptime(yymmdd, "%y%m%d")
        except ValueError:
            return None
        return (base + timedelta(days=1)).replace(tzinfo=timezone.utc) - timedelta(hours=1)
    try:
        return datetime.strptime(yymmdd + hhmm, "%y%m%d%H%M").replace(tzinfo=timezone.utc) - timedelta(hours=1)
    except ValueError:
        return None


def _parse_two_tube_header_range(header_line: str) -> dict[str, Any] | None:
    """Parse PRN survey window from header tokens like 0000 081225 2345 081325 0015."""
    match = _TWO_TUBE_HEADER_RANGE_RE.search(header_line)
    if not match:
        return None
    start_hhmm, start_mmddyy, end_hhmm, end_mmddyy, interval_token = match.groups()
    if not _valid_mmddyy_token(start_mmddyy) or not _valid_mmddyy_token(end_mmddyy):
        return None
    try:
        interval_minutes = int(interval_token)
    except ValueError:
        return None
    if interval_minutes <= 0:
        return None
    return {
        "start_hhmm": start_hhmm,
        "start_mmddyy": start_mmddyy,
        "end_hhmm": end_hhmm,
        "end_mmddyy": end_mmddyy,
        "interval_minutes": interval_minutes,
        "multi_day": start_mmddyy != end_mmddyy,
    }


def _hhmm_to_minutes(hhmm: str, *, semantics: str) -> int:
    if hhmm == "2400":
        return 0 if semantics == "start_time" else 24 * 60
    if len(hhmm) != 4 or not hhmm.isdigit():
        return -1
    return int(hhmm[:2]) * 60 + int(hhmm[2:])


def _advance_mmddyy(mmddyy: str) -> str | None:
    if not _valid_mmddyy_token(mmddyy):
        return None
    base = datetime.strptime(mmddyy, "%m%d%y")
    return (base + timedelta(days=1)).strftime("%m%d%y")


def _prn_last_start_slot_hhmm(interval_minutes: int) -> str:
    """HHMM token for the final interval-start row on a full start-time PRN day."""
    minutes = (24 * 60 - max(1, interval_minutes)) % (24 * 60)
    if minutes == 0:
        return "2400"
    return f"{minutes // 60:02d}{minutes % 60:02d}"


def _detect_prn_time_semantics(
    header_range: dict[str, Any] | None,
    first_row_hhmm: str | None,
    last_row_hhmm: str | None,
    *,
    interval_minutes: int = 60,
) -> str:
    """Detect whether PRN row clocks are interval starts or interval ends.

    Volume TXT always stores interval_start. Class TXT always stores the interval
    end (handled in ``_parse_class_dt``). PRN volume exports vary:
    - last row ``2400`` -> end-of-interval clocks (subtract one survey step)
    - last row at the day's final start slot (e.g. ``2300`` hourly, ``2345`` @ 15 min)
      -> interval_start clocks
    - first row ``2400`` with later rows -> survey opens at midnight on start-time clocks
    - otherwise default to end-of-interval (most common PRN export)
    """
    _ = header_range
    if first_row_hhmm == "2400" and last_row_hhmm != "2400":
        return "start_time"
    if last_row_hhmm == "2400":
        return "end_time"
    if last_row_hhmm == _prn_last_start_slot_hhmm(interval_minutes):
        return "start_time"
    return "end_time"


def _parse_prn_start_time_dt(mmddyy: str, hhmm: str) -> datetime | None:
    """Map PRN row tokens directly to interval_start (start-time semantics)."""
    if not _valid_mmddyy_token(mmddyy):
        return None
    if hhmm == "2400":
        try:
            return datetime.strptime(mmddyy, "%m%d%y").replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    if len(hhmm) != 4 or not hhmm.isdigit():
        return None
    try:
        return datetime.strptime(mmddyy + hhmm, "%m%d%y%H%M").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _parse_prn_end_time_dt(
    mmddyy: str,
    hhmm: str,
    *,
    interval_minutes: int = 60,
) -> datetime | None:
    """Map PRN end-time tokens to interval_start by subtracting the survey interval."""
    if not _valid_mmddyy_token(mmddyy):
        return None
    if hhmm == "2400":
        try:
            base = datetime.strptime(mmddyy, "%m%d%y")
        except ValueError:
            return None
        return (base + timedelta(days=1)).replace(tzinfo=timezone.utc) - timedelta(
            minutes=interval_minutes
        )
    if len(hhmm) != 4 or not hhmm.isdigit():
        return None
    try:
        end_dt = datetime.strptime(mmddyy + hhmm, "%m%d%y%H%M").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return end_dt - timedelta(minutes=max(1, interval_minutes))


def _parse_prn_dt(mmddyy: str, hhmm: str, *, interval_minutes: int = 60) -> datetime | None:
    """Backward-compatible wrapper for hourly PRN end-time rows."""
    return _parse_prn_end_time_dt(mmddyy, hhmm, interval_minutes=interval_minutes)


def _parse_prn_row_interval_start(
    *,
    hhmm: str,
    current_mmddyy: str,
    semantics: str,
    interval_minutes: int,
    prev_hhmm: str | None,
    rollover_semantics: str | None = None,
) -> tuple[datetime | None, str]:
    date_token = current_mmddyy
    roll_sem = rollover_semantics or semantics
    if prev_hhmm is not None and _valid_mmddyy_token(date_token):
        prev_min = _hhmm_to_minutes(prev_hhmm, semantics=roll_sem)
        curr_min = _hhmm_to_minutes(hhmm, semantics=roll_sem)
        if prev_min >= 0 and curr_min >= 0 and curr_min < prev_min:
            advanced = _advance_mmddyy(date_token)
            if advanced:
                date_token = advanced

    if semantics == "start_time":
        interval_start = _parse_prn_start_time_dt(date_token, hhmm)
    else:
        interval_start = _parse_prn_end_time_dt(
            date_token,
            hhmm,
            interval_minutes=interval_minutes,
        )
    return interval_start, date_token


def _two_tube_date_token_from_header(header_line: str) -> str | None:
    """Return MMDDYY survey date from header (token immediately before 2400, else last MMDDYY)."""
    tokens = header_line.split()
    for index, token in enumerate(tokens):
        if (
            re.fullmatch(r"\d{6}", token)
            and index + 1 < len(tokens)
            and tokens[index + 1] == "2400"
        ):
            return token
    mmddyy_tokens = [token for token in tokens if _valid_mmddyy_token(token)]
    if mmddyy_tokens:
        return mmddyy_tokens[-1]
    return None


def _movement_from_prn_site_label(site_label: str | None) -> str | None:
    """Resolve a single movement from PRN site labels like 186.NB.IA.PD or 040.ew.sa.pd."""
    match = _TWO_TUBE_SITE_BOUND_RE.search(str(site_label or ""))
    if not match:
        return None
    pair = match.group(1).upper()
    if len(pair) != 2:
        return None
    if pair in _PRN_SITE_BOUND_ABBREV:
        return _PRN_SITE_BOUND_ABBREV[pair]
    if pair[0] in _TWO_TUBE_TOWARD_MOVEMENT and pair[1] in _TWO_TUBE_TOWARD_MOVEMENT:
        return _TWO_TUBE_TOWARD_MOVEMENT.get(pair[0])
    return None


def _two_tube_lane_movements_from_site_label(
    site_label: str | None,
) -> tuple[str | None, str | None]:
    """Peek PRN site labels encode lane bounds as .XY. (e.g. .ew. -> ET lane 1, WT lane 2)."""
    label = str(site_label or "")
    match = _TWO_TUBE_SITE_BOUND_RE.search(label)
    if match:
        pair = match.group(1).upper()
        if len(pair) == 2:
            return (
                _TWO_TUBE_TOWARD_MOVEMENT.get(pair[0]),
                _TWO_TUBE_TOWARD_MOVEMENT.get(pair[1]),
            )
    bound_match = re.search(r"\.([NSEW])B\.", label, re.IGNORECASE)
    if bound_match:
        movement = _TWO_TUBE_TOWARD_MOVEMENT.get(bound_match.group(1).upper())
        return movement, None
    return None, None


def _is_valid_two_tube_direction_token(token: str | None) -> bool:
    value = str(token or "").strip()
    return len(value) >= 2 and value[0] in "1234" and value[1] in "1234"


def _entry_exit_from_direction_token(token: str | None) -> tuple[str | None, str | None]:
    code_map = {"1": "N", "2": "E", "3": "S", "4": "W"}
    value = str(token or "").strip()
    if not _is_valid_two_tube_direction_token(value):
        return None, None
    entry = code_map.get(value[0])
    exit_ = code_map.get(value[1])
    return entry, exit_


def _movement_from_direction_token(token: str | None) -> str | None:
    entry, exit_ = _entry_exit_from_direction_token(token)
    return _movement(entry, exit_)


_MC_DIRECTION_OVERRIDE_CODES = frozenset({"NT", "ST", "ET", "WT"})


def _input_a_has_direction_bound(desc: str | None) -> bool:
    text = (desc or "").strip().lower()
    if not text or text == "a":
        return False
    bound_terms = (
        "north bound",
        "northbound",
        "south bound",
        "southbound",
        "east bound",
        "eastbound",
        "west bound",
        "westbound",
    )
    return any(term in text for term in bound_terms)


def _movement_from_input_a(desc: str | None) -> str | None:
    text = (desc or "").strip().lower()
    if "north bound" in text or "northbound" in text:
        return "NT"
    if "south bound" in text or "southbound" in text:
        return "ST"
    if "east bound" in text or "eastbound" in text:
        return "ET"
    if "west bound" in text or "westbound" in text:
        return "WT"
    return None


def _two_tube_has_resolved_direction(parsed: dict[str, Any]) -> bool:
    if parsed.get("lane_1_movement"):
        return True
    if _movement_from_direction_token(parsed.get("direction_token")):
        return True
    return bool(parsed.get("movement"))


def mc_volume_requires_direction_choice(
    parsed: dict[str, Any],
    *,
    original_filename: str | None = None,
) -> bool:
    if str(parsed.get("kind") or "").lower() != _KIND_VOLUME:
        return False
    source_name = original_filename or parsed.get("source_file")
    if extract_mc_movement_from_filename(source_name):
        return False
    if parsed.get("format") == "two_tube":
        return not _two_tube_has_resolved_direction(parsed)
    channel_desc = parsed.get("channel_a_desc")
    if not channel_desc or str(channel_desc).strip().upper() == "A":
        return True
    return not _input_a_has_direction_bound(channel_desc)


def mc_volume_direction_resolved(
    parsed: dict[str, Any],
    *,
    original_filename: str | None = None,
    movement_override: str | None = None,
) -> bool:
    if not mc_volume_requires_direction_choice(parsed, original_filename=original_filename):
        return True
    override = str(movement_override or "").strip().upper()
    return override in _MC_DIRECTION_OVERRIDE_CODES


def detect_mc_txt_kind(path: str | Path) -> Literal["class", "volume"] | None:
    lines = [line.strip() for line in _read_lines(path) if line.strip()]
    if not lines:
        return None
    window = lines[:20]
    if any(line.startswith("*BEGIN") for line in lines[:5]):
        return _KIND_CLASS
    if any(line.startswith("*CLASS") for line in lines):
        return _KIND_CLASS
    if any(line.startswith("*BEGIN") for line in window):
        return _KIND_CLASS
    if any(_CLASS_DATA_ROW_RE.match(line) for line in window):
        return _KIND_CLASS
    if _looks_like_class_prn(window) or _looks_like_class_prn(lines[:40]):
        return _KIND_CLASS
    if _looks_like_two_tube_header(window):
        return _KIND_VOLUME
    text = "\n".join(window).lower()
    if "metrocount traffic executive" in text or "event list report" in text:
        return _KIND_VOLUME
    if any(line.startswith("20") and "," in line for line in window):
        return _KIND_VOLUME
    if any(_is_two_tube_data_row(line) for line in window):
        return _KIND_VOLUME
    for line in window:
        tokens = line.split()
        if len(tokens) >= 16 and tokens[0].isdigit() and len(tokens[0]) == 6 and len(tokens) > 2 and tokens[2] in {"1", "2"}:
            return _KIND_CLASS
    return None


def parse_mc_volume_two_tube_file(path: str | Path) -> dict[str, Any] | None:
    raw_text = _read_text(path)
    if raw_text is None:
        return None
    lines = raw_text.splitlines()
    if not lines:
        return None

    non_empty = [line.strip() for line in lines if line.strip()]
    if len(non_empty) < 2:
        return None

    first_data_idx = _first_two_tube_data_line_index(lines)
    if first_data_idx is None:
        return None
    header_lines_raw = lines[:first_data_idx]

    header_line = non_empty[0]
    header_tokens = header_line.split()
    site_label = header_tokens[0] if header_tokens else None
    header_range = _parse_two_tube_header_range(header_line)
    date_token = (
        str(header_range.get("start_mmddyy") or "")
        if header_range
        else (_two_tube_date_token_from_header(header_line) or "")
    )
    site_name = _two_tube_site_name_from_header_lines(header_lines_raw) or Path(path).stem

    direction_token = None
    for token in _EIGHT_DIGIT_TOKEN_RE.findall(non_empty[1]):
        if _is_valid_two_tube_direction_token(token):
            direction_token = token
            break

    lane_1_movement, lane_2_movement = _two_tube_lane_movements_from_site_label(site_label)
    movement = (
        lane_1_movement
        or _movement_from_direction_token(direction_token)
        or _movement_from_prn_site_label(site_label)
    )
    dir_entry, dir_exit = _entry_exit_from_direction_token(direction_token)
    entry_name, exit_name = _entry_exit_from_movement(
        movement,
        fallback_entry=dir_entry,
        fallback_exit=dir_exit,
    )

    parsed_data_rows: list[tuple[str, str, str]] = []
    for line in lines[first_data_idx:]:
        stripped = line.strip()
        if not stripped:
            continue
        parsed_row = _parse_two_tube_row_line(stripped)
        if not parsed_row:
            continue
        parsed_data_rows.append(parsed_row)

    if not parsed_data_rows:
        return None

    interval_minutes = int(header_range.get("interval_minutes") or 60) if header_range else 60
    detected_time_semantics = _detect_prn_time_semantics(
        header_range,
        parsed_data_rows[0][0],
        parsed_data_rows[-1][0],
        interval_minutes=interval_minutes,
    )
    # Most PRN rows are end times; midnight-opening or end-of-day start-slot rows use start-time semantics.
    time_semantics = detected_time_semantics
    current_date = date_token
    prev_hhmm: str | None = None
    rows: list[dict[str, Any]] = []
    for hhmm, lane_1_token, lane_2_token in parsed_data_rows:
        interval_start, current_date = _parse_prn_row_interval_start(
            hhmm=hhmm,
            current_mmddyy=current_date,
            semantics=time_semantics,
            interval_minutes=interval_minutes,
            prev_hhmm=prev_hhmm,
            rollover_semantics=detected_time_semantics,
        )
        prev_hhmm = hhmm
        if interval_start is None:
            continue
        lane_1 = int(lane_1_token)
        lane_2 = int(lane_2_token)
        rows.append(
            {
                "interval_start": interval_start,
                "time_str": hhmm,
                "lane_1": lane_1,
                "lane_2": lane_2,
            }
        )

    if not rows:
        return None

    return {
        "kind": _KIND_VOLUME,
        "format": "two_tube",
        "source_file": Path(path).name,
        "site_name": site_name,
        "site_label": site_label,
        "direction_token": direction_token,
        "lane_1_movement": lane_1_movement,
        "lane_2_movement": lane_2_movement,
        "movement": movement,
        "entry_name": entry_name,
        "exit_name": exit_name,
        "header_range": header_range,
        "time_semantics": time_semantics,
        "detected_time_semantics": detected_time_semantics,
        "interval_minutes": interval_minutes,
        "header_lines_raw": header_lines_raw,
        "footer_lines_raw": [],
        "raw_text": raw_text,
        "rows": rows,
    }


def parse_mc_volume_txt_file(path: str | Path) -> dict[str, Any] | None:
    raw_text = _read_text(path)
    if raw_text is None:
        return None
    lines = raw_text.splitlines()
    if not lines:
        return None

    meta: dict[str, Any] = {
        "kind": _KIND_VOLUME,
        "source_file": Path(path).name,
        "site_id": "",
        "site_name": "",
        "channel_a_desc": "A",
        "channel_b_desc": "B",
        "channel_a_lane": 1,
        "channel_b_lane": 2,
        "filter_start": None,
        "filter_end": None,
        "survey_start": None,
        "survey_end": None,
        "profile_events": None,
        "header_lines_raw": [],
        "footer_lines_raw": [],
        "raw_text": raw_text,
        "rows": [],
    }

    in_data = False
    header_complete = False
    rows: list[dict[str, Any]] = []
    first_data_idx: int | None = None
    last_data_idx: int | None = None

    for idx, line in enumerate(lines):
        stripped = line.strip()
        if not stripped:
            continue
        match = _SITE_RE.match(stripped)
        if match:
            meta["site_id"] = match.group(1).strip()
            meta["site_name"] = match.group(2).strip()
            continue
        match = _INPUT_RE.match(stripped)
        if match:
            if match.group(1).upper() == "A":
                meta["channel_a_desc"] = match.group(2).strip()
                meta["channel_a_lane"] = int(match.group(3) or 1)
            else:
                meta["channel_b_desc"] = match.group(2).strip()
                meta["channel_b_lane"] = int(match.group(3) or 2)
            continue
        match = _FILTER_RE.match(stripped)
        if match:
            meta["filter_start"] = _parse_mc_datetime(match.group(1))
            meta["filter_end"] = _parse_mc_datetime(match.group(2))
            continue
        match = _SURVEY_RE.match(stripped)
        if match:
            meta["survey_start"] = _parse_mc_datetime(match.group(1))
            meta["survey_end"] = _parse_mc_datetime(match.group(2))
            continue
        match = _PROFILE_EVENTS_RE.match(stripped)
        if match:
            meta["profile_events"] = float(match.group(1))
            in_data = False
            continue
        if stripped.lower().startswith("column legend:"):
            in_data = True
            continue
        if stripped.lower().startswith("in profile:"):
            in_data = False
            continue
        if not in_data:
            continue
        match = _DATA_ROW_RE.match(stripped)
        if not match:
            continue
        header_complete = True
        if first_data_idx is None:
            first_data_idx = idx
        last_data_idx = idx
        interval_start = _parse_volume_dt(match.group(1), match.group(2))
        if interval_start is None:
            continue
        rows.append(
            {
                "interval_start": interval_start,
                "date_str": match.group(1),
                "time_str": match.group(2),
                "channel_a": int(float(match.group(3))),
                "channel_b": int(float(match.group(4))),
            }
        )

    if not rows:
        return None

    header_end = first_data_idx if first_data_idx is not None else len(lines)
    footer_start = (last_data_idx + 1) if last_data_idx is not None else len(lines)
    meta["header_lines_raw"] = lines[:header_end]
    meta["footer_lines_raw"] = lines[footer_start:] if header_complete else []
    meta["rows"] = rows
    meta["interval_minutes"] = _detect_interval_minutes_from_timestamps(
        [row["interval_start"] for row in rows if row.get("interval_start") is not None]
    )
    return meta


def parse_mc_class_prn_file(path: str | Path) -> dict[str, Any] | None:
    """Parse Peek/PennDOT 13-bin class PRN into the same row shape as class TXT."""
    raw_text = _read_text(path)
    if raw_text is None:
        return None
    lines = raw_text.splitlines()
    if not lines:
        return None

    non_empty = [line.strip() for line in lines if line.strip()]
    if not _looks_like_class_prn(non_empty):
        return None

    first_data_idx = None
    parsed_data_rows: list[tuple[int, str, str, list[str]]] = []
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if not stripped:
            continue
        parsed_row = _parse_class_prn_row_line(stripped)
        if not parsed_row:
            continue
        if first_data_idx is None:
            first_data_idx = idx
        hhmm, _lane_code, count_tokens = parsed_row
        parsed_data_rows.append((idx, hhmm, _lane_code, count_tokens))

    if not parsed_data_rows:
        return None

    header_lines_raw = lines[: first_data_idx or 0]
    header_line = non_empty[0] if non_empty else ""
    header_tokens = header_line.split()
    site_label = header_tokens[0] if header_tokens else None
    header_range = _parse_two_tube_header_range(header_line)
    date_token = (
        str(header_range.get("start_mmddyy") or "")
        if header_range
        else (_two_tube_date_token_from_header(header_line) or "")
    )
    site_name = _two_tube_site_name_from_header_lines(header_lines_raw) or Path(path).stem
    class_header_tokens = _extract_class_prn_header_tokens(non_empty)
    class_column_labels = (
        _try_class_header_labels(class_header_tokens) if class_header_tokens else None
    )

    interval_minutes = int(header_range.get("interval_minutes") or 60) if header_range else 60
    detected_time_semantics = _detect_prn_time_semantics(
        header_range,
        parsed_data_rows[0][1],
        parsed_data_rows[-1][1],
        interval_minutes=interval_minutes,
    )
    time_semantics = detected_time_semantics
    current_date = date_token
    prev_hhmm: str | None = None
    rows: list[dict[str, Any]] = []
    last_data_idx = parsed_data_rows[-1][0]
    for _idx, hhmm, _lane_code, count_tokens in parsed_data_rows:
        interval_start, current_date = _parse_prn_row_interval_start(
            hhmm=hhmm,
            current_mmddyy=current_date,
            semantics=time_semantics,
            interval_minutes=interval_minutes,
            prev_hhmm=prev_hhmm,
            rollover_semantics=detected_time_semantics,
        )
        prev_hhmm = hhmm
        if interval_start is None:
            continue
        class_counts = [int(token) for token in count_tokens]
        rows.append(
            {
                "interval_start": interval_start,
                "direction": 1,
                "class_counts": class_counts,
                "time_str": hhmm,
            }
        )

    if not rows:
        return None

    return {
        "kind": _KIND_CLASS,
        "format": "class_prn",
        "source_file": Path(path).name,
        "site_name": site_name,
        "site_label": site_label,
        "class_header_tokens": class_header_tokens,
        "class_column_labels": class_column_labels,
        "header_range": header_range,
        "time_semantics": time_semantics,
        "detected_time_semantics": detected_time_semantics,
        "interval_minutes": interval_minutes,
        "header_lines_raw": header_lines_raw,
        "footer_lines_raw": lines[last_data_idx + 1 :],
        "raw_text": raw_text,
        "rows": rows,
    }


def parse_mc_class_txt_file(path: str | Path) -> dict[str, Any] | None:
    raw_text = _read_text(path)
    if raw_text is None:
        return None
    lines = raw_text.splitlines()
    if not lines:
        return None

    rows: list[dict[str, Any]] = []
    first_data_idx: int | None = None
    last_data_idx: int | None = None
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if not stripped or stripped.startswith("*"):
            continue
        match = _CLASS_DATA_ROW_RE.match(stripped)
        if not match:
            continue
        if first_data_idx is None:
            first_data_idx = idx
        last_data_idx = idx
        interval_start = _parse_class_dt(match.group(1), match.group(2))
        if interval_start is None:
            continue
        class_counts = [int(value) for value in match.group(4).split()]
        if len(class_counts) != 13:
            continue
        rows.append(
            {
                "interval_start": interval_start,
                "direction": int(match.group(3)),
                "class_counts": class_counts,
            }
        )

    if not rows:
        return None

    header_end = first_data_idx if first_data_idx is not None else len(lines)
    footer_start = (last_data_idx + 1) if last_data_idx is not None else len(lines)
    non_empty = [line.strip() for line in lines if line.strip()]
    class_header_tokens = _extract_class_header_tokens(non_empty)
    class_column_labels = (
        _try_class_header_labels(class_header_tokens) if class_header_tokens else None
    )
    return {
        "kind": _KIND_CLASS,
        "source_file": Path(path).name,
        "site_name": Path(path).stem,
        "class_header_tokens": class_header_tokens,
        "class_column_labels": class_column_labels,
        "header_lines_raw": lines[:header_end],
        "footer_lines_raw": lines[footer_start:],
        "raw_text": raw_text,
        "rows": rows,
    }


def parse_mc_txt_file(path: str | Path) -> dict[str, Any] | None:
    kind = detect_mc_txt_kind(path)
    if kind == _KIND_CLASS:
        parsed_class_prn = parse_mc_class_prn_file(path)
        if parsed_class_prn is not None:
            return parsed_class_prn
        return parse_mc_class_txt_file(path)
    if kind == _KIND_VOLUME:
        parsed_two_tube = parse_mc_volume_two_tube_file(path)
        if parsed_two_tube is not None:
            return parsed_two_tube
        return parse_mc_volume_txt_file(path)
    return None


def _collect_mc_postupload_data_errors(
    path: str | Path,
    parsed: dict[str, Any] | None,
    *,
    kind: Literal["class", "volume"],
    non_empty_lines: list[str],
    original_filename: str | None,
) -> tuple[list[str], list[str]]:
    """Post-upload data validation: timestamps, counts, interval order, direction checks."""
    errors: list[str] = []
    warnings: list[str] = []

    if kind == _KIND_CLASS:
        if _looks_like_class_prn(non_empty_lines):
            for message in _collect_mc_preupload_class_prn_time_token_errors(non_empty_lines):
                errors.append(message)
        else:
            for message in _collect_mc_preupload_class_datetime_token_errors(non_empty_lines):
                errors.append(message)
    elif kind == _KIND_VOLUME:
        if _is_two_tube_volume_file(path, parsed=parsed) or _is_volume_prn_source(original_filename):
            for message in _collect_mc_preupload_two_tube_time_token_errors(non_empty_lines):
                errors.append(message)
            for message in _collect_two_tube_raw_lane_errors(path):
                errors.append(message)
        else:
            for message in _collect_mc_preupload_volume_datetime_token_errors(non_empty_lines):
                errors.append(message)

    if not parsed:
        return errors, warnings

    if not _parsed_rows_have_count_values(parsed, kind):
        warnings.append("File has completely empty count fields")

    for message in _collect_mc_preupload_interval_order_errors(parsed, kind=kind):
        warnings.append(message)

    volume_needs_direction = (
        kind == _KIND_VOLUME
        and mc_volume_requires_direction_choice(parsed, original_filename=original_filename)
    )
    if kind == _KIND_VOLUME and not volume_needs_direction:
        for message in _collect_mc_direction_mismatch_errors(
            parsed,
            original_filename=original_filename,
        ):
            errors.append(message)

    return errors, warnings


def validate_mc_upload_file(path: str | Path, *, original_filename: str | None = None) -> tuple[list[str], list[str], Literal["class", "volume"] | None]:
    errors: list[str] = []
    warnings: list[str] = []
    source_name = original_filename or Path(path).name
    lines = _read_lines(path)
    non_empty = [line.strip() for line in lines if line.strip()]
    kind = detect_mc_txt_kind(path)

    if not non_empty:
        errors.append("File has no readable content")
        return errors, warnings, kind
    if kind is None:
        errors.append("Unknown MetroCount TXT format")
        return errors, warnings, kind

    if kind == _KIND_CLASS:
        _validate_class_file(path, non_empty, source_name, errors, warnings)
    else:
        _validate_volume_file(path, non_empty, errors, warnings, source_filename=source_name)

    parsed = parse_mc_txt_file(path)
    if kind in {_KIND_CLASS, _KIND_VOLUME}:
        post_errors, post_warnings = _collect_mc_postupload_data_errors(
            path,
            parsed,
            kind=kind,
            non_empty_lines=non_empty,
            original_filename=original_filename,
        )
        for message in post_errors:
            if message not in errors:
                errors.append(message)
        for message in post_warnings:
            if message not in warnings:
                warnings.append(message)

    return errors, warnings, kind


def validate_mc_preupload_file(
    path: str | Path,
    *,
    original_filename: str | None = None,
) -> tuple[list[str], Literal["class", "volume"] | None]:
    """Pre-upload gate: file type, MetroCount class/volume format, and DB schema mapping."""
    kind = detect_mc_txt_kind(path)
    deduped_errors: list[str] = []
    seen_errors: set[str] = set()

    def add_error(message: str) -> None:
        msg = str(message or "").strip()
        if not msg or msg in seen_errors:
            return
        seen_errors.add(msg)
        deduped_errors.append(msg)

    # Enforce filename conventions at pre-upload time so users get feedback before enqueue.
    if original_filename:
        filename_error = validate_mc_filename(original_filename)
        if filename_error:
            add_error(filename_error)

    lines = _read_lines(path)
    non_empty = [line.strip() for line in lines if line.strip()]
    if not non_empty:
        add_error("File has no readable content")

    if kind is None:
        add_error("Unknown MetroCount TXT format")
        return deduped_errors, kind

    is_two_tube_volume = _is_two_tube_volume_file(path) or (
        _is_volume_prn_source(original_filename) and not _looks_like_class_prn(non_empty)
    )
    if kind == _KIND_CLASS:
        if _looks_like_class_prn(non_empty):
            for message in _collect_mc_preupload_class_prn_header_errors(non_empty):
                add_error(message)
        else:
            for message in _collect_mc_preupload_class_format_errors(non_empty):
                add_error(message)
            for message in _collect_mc_preupload_class_header_errors(non_empty):
                add_error(message)
    elif kind == _KIND_VOLUME:
        for message in _collect_mc_preupload_volume_format_errors(
            non_empty,
            is_two_tube=is_two_tube_volume,
        ):
            add_error(message)

    parsed = parse_mc_txt_file(path)
    if kind == _KIND_VOLUME and (
        _is_two_tube_volume_file(path, parsed=parsed)
        or (
            _is_volume_prn_source(original_filename)
            and not _looks_like_class_prn(non_empty)
        )
    ):
        if not parsed:
            header_window = [line.strip() for line in non_empty[:20]]
            if _looks_like_two_tube_header(header_window) or _is_volume_prn_source(original_filename):
                return deduped_errors, kind
            add_error("File could not be parsed for pre-upload validation")
            return deduped_errors, kind

        parsed_rows = list(parsed.get("rows") or [])
        if not parsed_rows:
            # Header-only PRN files are still a recognizable upload type; direction is chosen later.
            return deduped_errors, kind

        volume_needs_direction = mc_volume_requires_direction_choice(
            parsed,
            original_filename=original_filename,
        )
        if not volume_needs_direction:
            normalized_rows = normalize_mc_txt_rows(
                {**parsed, "kind": _KIND_VOLUME, "source_file": original_filename or Path(path).name},
            )
            for message in _collect_mc_preupload_schema_errors(parsed, normalized_rows):
                add_error(message)

        return deduped_errors, kind

    if not parsed:
        # Class/volume with recognizable structure but no countable rows — surface as missing data,
        # not a generic parse failure (REG26: required row / empty body).
        if kind == _KIND_CLASS and not deduped_errors:
            has_begin = any(line.startswith("*BEGIN") for line in non_empty)
            has_class = any(line.startswith("*CLASS") for line in non_empty)
            has_end = any(line.startswith("*END") for line in non_empty)
            if _looks_like_class_prn(non_empty) or (has_begin and has_class and has_end):
                add_error("File has no data rows for upload")
            else:
                add_error("File could not be parsed for pre-upload validation")
        elif kind == _KIND_VOLUME and not deduped_errors:
            add_error("File has no data rows for upload")
        else:
            add_error("File could not be parsed for pre-upload validation")
        return deduped_errors, kind

    parsed_rows = list(parsed.get("rows") or [])
    if not parsed_rows:
        add_error("File has no data rows for upload")
        return deduped_errors, kind

    normalized_rows: list[dict[str, Any]] = []
    volume_needs_direction = (
        kind == _KIND_VOLUME
        and mc_volume_requires_direction_choice(parsed, original_filename=original_filename)
    )
    if kind == _KIND_VOLUME and not volume_needs_direction:
        normalized_rows = normalize_mc_txt_rows(
            {**parsed, "kind": _KIND_VOLUME, "source_file": original_filename or Path(path).name},
        )
    elif kind == _KIND_CLASS:
        normalized_rows = normalize_mc_txt_rows(
            {
                **parsed,
                "kind": _KIND_CLASS,
                "site_name": parsed.get("site_name") or Path(original_filename or path).stem,
                "source_file": original_filename or Path(path).name,
            },
        )
    for message in _collect_mc_preupload_schema_errors(parsed, normalized_rows):
        add_error(message)

    return deduped_errors, kind


def _collect_two_tube_raw_lane_errors(path: str | Path) -> list[str]:
    """Schema-blocking lane count issues on raw two-tube tokens."""
    errors: list[str] = []
    non_numeric = 0
    candidate_re = re.compile(r"^(\d{2})\s+(\d{2})\s+(?:0|1|2)\s+(\d{4})\s+(\S+)(?:\s+(\S+))?\s*$")
    lines = _read_lines(path)
    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("*"):
            continue
        candidate = candidate_re.match(stripped)
        if not candidate:
            continue
        lane_mode = stripped.split()[2] if len(stripped.split()) > 2 else ""
        lane_2_default = "0" if lane_mode in {"0", "1"} else (candidate.group(5) or "0")
        for token in (candidate.group(4), lane_2_default):
            cleaned = str(token or "").strip()
            if not cleaned or not _is_integer_count_token(cleaned):
                non_numeric += 1

    if non_numeric:
        errors.append(f"{non_numeric} row(s) have non-numeric count values.")
    return errors


def _collect_mc_preupload_schema_errors(
    parsed: dict[str, Any],
    normalized_rows: list[dict[str, Any]],
) -> list[str]:
    """Pre-upload DB schema mapping checks (column/lane/movement mapping only)."""
    errors: list[str] = []
    kind = str(parsed.get("kind") or "").lower()

    if kind == _KIND_CLASS and normalized_rows:
        bad_types = False
        missing_movement = False
        for row in normalized_rows:
            types = row.get("types")
            movement = row.get("movement")
            if not movement:
                missing_movement = True
            if not isinstance(types, list) or not types:
                bad_types = True
                continue
            for type_token in types:
                token = str(type_token or "").strip().upper()
                if not re.fullmatch(r"FHWA(?:[1-9]|1[0-3])", token):
                    bad_types = True
                    break
            if bad_types:
                break
        if bad_types:
            errors.append("Class rows contain invalid FHWA class mapping values.")
        if missing_movement:
            errors.append("Class rows are missing movement mapping.")
    elif kind == _KIND_VOLUME and normalized_rows:
        invalid_lane = False
        for row in normalized_rows:
            lane = row.get("lane")
            if not isinstance(lane, int) or lane < 1:
                invalid_lane = True
                break
        if invalid_lane:
            errors.append("Volume rows have invalid lane mapping.")

    return errors


def _collect_mc_normalized_schema_errors(
    parsed: dict[str, Any],
    normalized_rows: list[dict[str, Any]],
) -> list[str]:
    """Schema-blocking issues on normalized rows (mapping + count value types)."""
    errors = _collect_mc_preupload_schema_errors(parsed, normalized_rows)

    null_count_values = 0
    non_numeric_count_values = 0
    for row in normalized_rows:
        value = row.get("count_value")
        if value is None:
            null_count_values += 1
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            non_numeric_count_values += 1

    if null_count_values:
        errors.append(f"{null_count_values} row(s) have null count values.")
    if non_numeric_count_values:
        errors.append(f"{non_numeric_count_values} row(s) have non-numeric count values.")

    return errors


def _parsed_rows_have_count_values(parsed: dict[str, Any], kind: Literal["class", "volume"] | None) -> bool:
    rows = list(parsed.get("rows") or [])
    if not rows:
        return False

    if kind == _KIND_CLASS:
        for row in rows:
            counts = row.get("class_counts") or []
            if any(isinstance(value, (int, float)) for value in counts):
                return True
        return False

    if parsed.get("format") == "two_tube":
        for row in rows:
            lane_1 = row.get("lane_1")
            lane_2 = row.get("lane_2")
            if isinstance(lane_1, (int, float)) or isinstance(lane_2, (int, float)):
                return True
        return False

    for row in rows:
        channel_a = row.get("channel_a")
        channel_b = row.get("channel_b")
        if isinstance(channel_a, (int, float)) or isinstance(channel_b, (int, float)):
            return True
    return False


def _validate_class_file(
    path: str | Path,
    non_empty_lines: list[str],
    source_name: str,
    errors: list[str],
    warnings: list[str],
) -> None:
    if _looks_like_class_prn(non_empty_lines):
        _validate_class_prn_file(path, non_empty_lines, source_name, errors, warnings)
        return

    first_line = non_empty_lines[0]
    if not first_line.startswith("*BEGIN"):
        errors.append("Class file must begin with *BEGIN")

    if not any(line.startswith("*CLASS") for line in non_empty_lines):
        errors.append("Class file missing *CLASS header line")

    begin_line = next((line for line in non_empty_lines if line.startswith("*BEGIN")), None)
    end_line = next((line for line in non_empty_lines if line.startswith("*END")), None)
    if begin_line is None:
        errors.append("Class file missing *BEGIN line")
    if end_line is None:
        errors.append("Class file missing *END line")
    if begin_line and end_line:
        if begin_line.replace("*BEGIN", "", 1).strip() != end_line.replace("*END", "", 1).strip():
            errors.append("*END footer does not match *BEGIN header")

    begin_parts = (begin_line or "").split()
    if len(begin_parts) >= 4:
        begin_site = begin_parts[3]
        file_site = extract_mc_site_id_from_filename(source_name)
        if file_site is not None and begin_site.isdigit() and int(file_site) != int(begin_site):
            errors.append("Class header site ID does not match filename site ID")

    row_keys: set[tuple[str, str, str]] = set()
    hour_dirs: dict[tuple[str, str], set[str]] = {}
    totals_by_hour: dict[tuple[str, str, str], int] = {}
    malformed_samples: list[str] = []
    prev_ts: datetime | None = None
    dates: set[str] = set()
    for line in non_empty_lines:
        if line.startswith("*"):
            continue
        candidate = re.match(r"^(\d{6})\s+(\d{4})\s+([12])\s+(.+)$", line)
        strict_match = _CLASS_DATA_ROW_STRICT_RE.match(line)
        loose_match = _CLASS_DATA_ROW_RE.match(line)
        if candidate:
            hour_key = (candidate.group(1), candidate.group(2))
            hour_dirs.setdefault(hour_key, set()).add(candidate.group(3))

        if candidate and not loose_match:
            if len(malformed_samples) < 3:
                malformed_samples.append(line)
            continue

        if candidate and loose_match and not strict_match:
            counts_tokens = candidate.group(4).split()
            if len(counts_tokens) == 13 and any(not re.fullmatch(r"-?\d{4}", token) for token in counts_tokens):
                if len(malformed_samples) < 3:
                    malformed_samples.append(line)

        if loose_match and not strict_match:
            errors.append("Class data row counts must be 4-digit zero-padded integers")
            continue
        if not strict_match:
            continue
        date_token = strict_match.group(1)
        time_token = strict_match.group(2)
        direction_token = strict_match.group(3)
        datetime_error = _validate_class_row_datetime_tokens(date_token, time_token)
        if datetime_error:
            errors.append(datetime_error)
            continue
        counts = [int(value) for value in strict_match.group(4).split()]
        ts = _parse_class_dt(date_token, time_token)
        if ts is None:
            errors.append(f"Invalid date/time in class row: {date_token} {time_token}")
            continue
        key = (date_token, time_token, direction_token)
        if key in row_keys:
            errors.append(f"Duplicate class row: {date_token} {time_token} direction {direction_token}")
        row_keys.add(key)
        dates.add(date_token)
        hour_key = (date_token, time_token)
        hour_dirs.setdefault(hour_key, set()).add(direction_token)
        totals_by_hour[key] = sum(counts)
        if prev_ts is not None:
            delta = ts - prev_ts
            if delta.total_seconds() < 0:
                warnings.append(
                    "Non-chronological: "
                    f"{_format_gap_clock_label(prev_ts, kind=_KIND_CLASS)} -> "
                    f"{_format_gap_clock_label(ts, kind=_KIND_CLASS)}"
                )
            elif delta.total_seconds() not in {0, 3600}:
                warnings.append(
                    f"Gap {int(delta.total_seconds() // 60)}min: "
                    f"{_format_gap_range_label(prev_ts, ts, kind=_KIND_CLASS)}"
                )
        prev_ts = ts

    if malformed_samples:
        errors.append(
            "Non-numeric class counts detected: "
            + " | ".join(malformed_samples)
        )

    if len(dates) > 2:
        warnings.append("Spans more than 2 dates")

    for hour_key, dirs in hour_dirs.items():
        if not {"1", "2"}.issubset(dirs):
            warnings.append(f"Missing direction at {hour_key[0]} {hour_key[1]}")

    for total in totals_by_hour.values():
        if total > 5000:
            warnings.append(f"High hourly total: {total}")
            break


def _validate_class_prn_file(
    path: str | Path,
    non_empty_lines: list[str],
    source_name: str,
    errors: list[str],
    warnings: list[str],
) -> None:
    header_tokens = _extract_class_prn_header_tokens(non_empty_lines)
    if header_tokens is None:
        errors.append("Class PRN file missing 13-bin classification header")
    else:
        for message in _validate_class_header_tokens(header_tokens):
            errors.append(message)

    first_line_tokens = non_empty_lines[0].split() if non_empty_lines else []
    header_site = first_line_tokens[0] if first_line_tokens else ""
    file_site = extract_mc_site_id_from_filename(source_name)
    if file_site is not None and header_site.isdigit() and int(file_site) != int(header_site):
        errors.append("Class header site ID does not match filename site ID")

    malformed_samples: list[str] = []
    row_keys: set[str] = set()
    totals_by_hour: dict[str, int] = {}
    candidate_re = re.compile(r"^(\d{2})\s+(\d{2})\s+\d+\s+(\d{4})\s+(.+)$")
    for line in non_empty_lines:
        candidate = candidate_re.match(line)
        parsed_row = _parse_class_prn_row_line(line)
        if candidate and not parsed_row:
            count_tokens = candidate.group(4).split()
            if len(count_tokens) == 13:
                if len(malformed_samples) < 3:
                    malformed_samples.append(line)
            continue
        if not parsed_row:
            continue
        hhmm, _lane_code, count_tokens = parsed_row
        if any(not _is_integer_count_token(token) for token in count_tokens):
            if len(malformed_samples) < 3:
                malformed_samples.append(line)
            continue
        datetime_error = _validate_class_row_datetime_tokens("250101", hhmm)
        if datetime_error:
            errors.append(datetime_error.replace("class row", "class PRN row"))
            continue
        if hhmm in row_keys:
            errors.append(f"Duplicate class PRN row: {hhmm}")
        row_keys.add(hhmm)
        totals_by_hour[hhmm] = sum(int(token) for token in count_tokens)

    if malformed_samples:
        errors.append(
            "Non-numeric class counts detected: "
            + " | ".join(malformed_samples)
        )

    parsed = parse_mc_class_prn_file(path)
    if not parsed:
        warnings.append("Unable to parse class PRN rows")
        return

    prev_ts: datetime | None = None
    seen_times: set[datetime] = set()
    for row in parsed.get("rows", []):
        ts = row.get("interval_start")
        if not isinstance(ts, datetime):
            warnings.append("Class PRN row has invalid timestamp")
            continue
        if ts in seen_times:
            warnings.append(f"Duplicate timestamp: {ts.isoformat()}")
        seen_times.add(ts)
        if prev_ts is not None:
            delta = ts - prev_ts
            if delta.total_seconds() < 0:
                warnings.append(
                    "Non-chronological: "
                    f"{_format_gap_clock_label(prev_ts, kind=_KIND_CLASS)} -> "
                    f"{_format_gap_clock_label(ts, kind=_KIND_CLASS)}"
                )
            elif delta.total_seconds() not in {0, 3600}:
                warnings.append(
                    f"Gap {int(delta.total_seconds() // 60)}min: "
                    f"{_format_gap_range_label(prev_ts, ts, kind=_KIND_CLASS)}"
                )
        prev_ts = ts

    for total in totals_by_hour.values():
        if total > 5000:
            warnings.append(f"High hourly total: {total}")
            break


def _is_volume_prn_source(source_filename: str | None) -> bool:
    name = str(source_filename or "")
    return Path(name).suffix.lower() == ".prn"


def _validate_two_tube_volume_rows(
    parsed_two_tube: dict[str, Any],
    warnings: list[str],
) -> None:
    seen_times: set[datetime] = set()
    for row in parsed_two_tube.get("rows", []):
        ts = row.get("interval_start")
        if not isinstance(ts, datetime):
            warnings.append("Two-tube volume row has invalid timestamp")
            continue
        if ts in seen_times:
            warnings.append(f"Duplicate timestamp (two-tube): {ts.isoformat()}")
        seen_times.add(ts)


def _validate_volume_file(
    path: str | Path,
    non_empty_lines: list[str],
    errors: list[str],
    warnings: list[str],
    *,
    source_filename: str | None = None,
) -> None:
    malformed_samples: list[str] = []

    if any(_is_two_tube_data_row(line) for line in non_empty_lines):
        candidate_re = re.compile(r"^(\d{2})\s+(\d{2})\s+(?:0|1|2)\s+(\d{4})\s+(\S+)(?:\s+(\S+))?\s*$")
        for line in non_empty_lines:
            if line.startswith("*"):
                continue
            candidate = candidate_re.match(line)
            strict = _parse_two_tube_row_line(line)
            if candidate and not strict:
                lane1_token = candidate.group(4).strip()
                lane_mode = line.split()[2] if len(line.split()) > 2 else ""
                lane2_token = "0" if lane_mode in {"0", "1"} else (candidate.group(5) or "0").strip()
                if not _is_integer_count_token(lane1_token) or not _is_integer_count_token(lane2_token):
                    if len(malformed_samples) < 3:
                        malformed_samples.append(line)
        if malformed_samples:
            errors.append(
                "Non-numeric count values: "
                + " | ".join(malformed_samples)
            )

        parsed_two_tube = parse_mc_volume_two_tube_file(path)
        if not parsed_two_tube:
            warnings.append("Unable to parse two-tube volume rows")
            return
        _validate_two_tube_volume_rows(parsed_two_tube, warnings)
        return

    if _is_volume_prn_source(source_filename):
        parsed_two_tube = parse_mc_volume_two_tube_file(path)
        if parsed_two_tube:
            _validate_two_tube_volume_rows(parsed_two_tube, warnings)
        return

    lower_text = "\n".join(non_empty_lines).lower()
    if "event list report" not in lower_text:
        errors.append("Missing Event List Report header")

    data_candidate_re = re.compile(r"^(\d{4}-\d{2}-\d{2}),(\d{2}:\d{2}),\s*([^,]*),\s*([^,]*)\s*$")
    for line in non_empty_lines:
        candidate = data_candidate_re.match(line)
        if not candidate:
            continue
        strict = _DATA_ROW_RE.match(line)
        if strict:
            continue
        a_token = candidate.group(3).strip()
        b_token = candidate.group(4).strip()
        if not _is_integer_count_token(a_token) or not _is_integer_count_token(b_token):
            if len(malformed_samples) < 3:
                malformed_samples.append(line)

    if malformed_samples:
        errors.append(
            "Non-numeric count values: "
            + " | ".join(malformed_samples)
        )

    parsed = parse_mc_volume_txt_file(path)
    if not parsed:
        errors.append("Unable to parse volume data rows")
        return

    if not parsed.get("site_id"):
        errors.append("Missing Site header")
    if not parsed.get("channel_a_desc") or parsed.get("channel_a_desc") == "A":
        errors.append("Missing Input A line")
    elif (
        not extract_mc_movement_from_filename(Path(path).name)
        and not _input_a_has_direction_bound(parsed.get("channel_a_desc"))
    ):
        warnings.append("Input A header is missing a direction/bound term (for example: South bound)")
    if (
        (parsed.get("survey_start") is None or parsed.get("survey_end") is None)
        and (parsed.get("filter_start") is None or parsed.get("filter_end") is None)
    ):
        warnings.append("Volume file missing parseable Survey Duration")

    seen_times: set[datetime] = set()
    prev_ts: datetime | None = None
    survey_start = parsed.get("survey_start") or parsed.get("filter_start")
    survey_end = parsed.get("survey_end") or parsed.get("filter_end")
    interval_minutes = int(
        parsed.get("interval_minutes")
        or _detect_interval_minutes_from_timestamps(
            [row.get("interval_start") for row in parsed.get("rows", []) if isinstance(row.get("interval_start"), datetime)]
        )
    )
    expected_step_seconds = max(1, interval_minutes) * 60
    for row in parsed.get("rows", []):
        ts = row.get("interval_start")
        if not isinstance(ts, datetime):
            errors.append("Invalid timestamp detected")
            continue
        if not _timestamp_aligns_to_interval(ts, interval_minutes):
            errors.append(
                f"Timestamp not aligned to {interval_minutes}-minute interval: {ts.isoformat()}"
            )
        if ts in seen_times:
            errors.append(f"Duplicate timestamp: {ts.isoformat()}")
        seen_times.add(ts)
        if prev_ts is not None:
            delta = ts - prev_ts
            if delta.total_seconds() < 0:
                warnings.append(
                    "Non-chronological: "
                    f"{_format_gap_clock_label(prev_ts, kind=_KIND_VOLUME)} -> "
                    f"{_format_gap_clock_label(ts, kind=_KIND_VOLUME)}"
                )
            elif delta.total_seconds() != expected_step_seconds:
                warnings.append(
                    f"Gap {int(delta.total_seconds() // 60)}min: "
                    f"{_format_gap_range_label(prev_ts, ts, kind=_KIND_VOLUME)}"
                )
        prev_ts = ts
        a_val = int(row.get("channel_a") or 0)
        b_val = int(row.get("channel_b") or 0)
        if a_val > 5000 or b_val > 5000:
            warnings.append(
                f"High count at {ts.isoformat()}: A={a_val}, B={b_val}"
            )
        if survey_start and survey_end:
            start_utc = survey_start.replace(tzinfo=timezone.utc)
            end_utc = survey_end.replace(tzinfo=timezone.utc)
            if not (start_utc <= ts <= end_utc + timedelta(hours=1)):
                errors.append(f"Timestamp outside survey duration: {ts.isoformat()}")
                break


def validate_mc_filename(filename: str) -> str | None:
    suffix = Path(filename or "").suffix.lower()
    if suffix not in {".txt", ".prn"}:
        return "Filename must end in .txt or .prn"
    if extract_mc_site_id_from_filename(filename) is None:
        return "Filename must begin with a numeric site ID (examples: 00004785.txt, 00004785_EB.txt, 00004785-EB.prn)"
    return None


def extract_mc_site_id_from_filename(filename: str) -> str | None:
    stem = Path(filename or "").stem.strip()
    if not stem:
        return None
    match = re.match(r"^(\d+)", stem)
    if not match:
        return None
    return str(int(match.group(1)))


def extract_mc_loc_index_from_filename(filename: str) -> str | None:
    """Numeric site prefix in MetroCount filenames → dim_loc.loc_index (not project ID)."""
    site = extract_mc_site_id_from_filename(filename)
    if site is None:
        return None
    from app.bt.bt_parse import parse_location_index

    return parse_location_index(site) or site.strip()


def _mc_filename_tokens(filename: str | None) -> list[str]:
    stem = Path(filename or "").stem.strip()
    if not stem:
        return []
    return [token for token in re.split(r"[\s_-]+", stem) if token]


def extract_mc_movement_from_filename(filename: str | None) -> str | None:
    stem = Path(filename or "").stem.strip().upper()
    if not stem:
        return None

    parts = _mc_filename_tokens(filename)
    if len(parts) >= 2:
        token = parts[1].strip().upper()
        match = re.fullmatch(r"([NSEW])B?(\d+)?", token)
        if match:
            direction = match.group(1)
            return {
                "N": "NT",
                "S": "ST",
                "E": "ET",
                "W": "WT",
            }.get(direction)

    match = re.match(r"^(\d+)([NSEW])B?(\d+)?$", stem)
    if match:
        direction = match.group(2)
        return {
            "N": "NT",
            "S": "ST",
            "E": "ET",
            "W": "WT",
        }.get(direction)
    return None


def extract_mc_lane_from_filename(filename: str | None) -> int | None:
    parts = _mc_filename_tokens(filename)
    if len(parts) >= 2:
        token = parts[1].strip().upper()
        # Accept N/S/E/W with optional B suffix, then a lane digit (e.g. E2, EB2)
        match = re.fullmatch(r"[NSEW]B?(\d+)", token)
        if match:
            try:
                lane = int(match.group(1))
            except ValueError:
                return None
            return lane if lane > 0 else None

    stem = Path(filename or "").stem.strip().upper()
    compact = re.search(r"[NSEW]B?(\d+)$", stem)
    if compact:
        try:
            lane = int(compact.group(1))
        except ValueError:
            return None
        return lane if lane > 0 else None
    return None


def _parse_class_movement_pair(class_movement_pair: str | None) -> tuple[str, str] | None:
    if not class_movement_pair:
        return None
    normalized = class_movement_pair.strip().upper().replace("_", "/").replace("-", "/")
    parts = [part.strip() for part in normalized.split("/") if part.strip()]
    if len(parts) != 2:
        return None
    dir1, dir2 = parts
    if _OPPOSITE_MOVEMENT.get(dir1) != dir2:
        return None
    return dir1, dir2


def _class_direction_movements(
    *,
    file_movement: str | None,
    class_movement_pair: str | None,
    class_movement_override: str | None,
) -> dict[int, str | None]:
    if file_movement:
        return {1: file_movement, 2: file_movement}

    parsed_pair = _parse_class_movement_pair(class_movement_pair)
    if parsed_pair is not None:
        return {1: parsed_pair[0], 2: parsed_pair[1]}

    # Backward compatibility for older clients that still send a single movement value.
    legacy = (class_movement_override or "").strip().upper()
    if legacy in _OPPOSITE_MOVEMENT:
        return {1: legacy, 2: _OPPOSITE_MOVEMENT[legacy]}

    return {1: "NT", 2: "ST"}


def _mc_class_lane_for_row(
    *,
    direction: int,
    file_movement: str | None,
    file_lane: int | None,
) -> int:
    """Class direction (1/2) is stored on lane; explicit filename lane suffix wins when present."""
    if file_movement and file_lane is not None:
        return file_lane
    return direction


def _mc_volume_row_payload(*, channel_b: int | None = None) -> dict[str, int] | None:
    if channel_b is None:
        return None
    return {"channel_b": int(channel_b)}


def normalize_mc_txt_rows(
    parsed: dict[str, Any],
    *,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> list[dict[str, Any]]:
    kind = parsed.get("kind")
    site_name = parsed.get("site_name") or Path(parsed.get("source_file") or "").stem
    source_name = parsed.get("source_file") or parsed.get("object_name")
    file_movement = extract_mc_movement_from_filename(source_name)
    file_lane = extract_mc_lane_from_filename(source_name)
    if kind == _KIND_CLASS:
        direction_movements = _class_direction_movements(
            file_movement=file_movement,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override,
        )
        rows: list[dict[str, Any]] = []
        for row in parsed.get("rows", []):
            direction = int(row.get("direction") or 1)
            movement = direction_movements.get(direction, direction_movements.get(1))
            direction_str = str(direction)
            class_column_labels = parsed.get("class_column_labels")
            for class_idx, count_val in enumerate(row.get("class_counts") or [], start=1):
                count = int(count_val or 0)
                fhwa_class = (
                    int(class_column_labels[class_idx - 1])
                    if isinstance(class_column_labels, list)
                    and len(class_column_labels) >= class_idx
                    else class_idx
                )
                entry_name, exit_name = _entry_exit_from_movement(
                    movement, fallback_entry=direction_str, fallback_exit=direction_str
                )
                rows.append(
                    {
                        "interval_start": row.get("interval_start"),
                        "movement": movement,
                        "types": [f"FHWA{fhwa_class}"],
                        "lane": _mc_class_lane_for_row(
                            direction=direction,
                            file_movement=file_movement,
                            file_lane=file_lane,
                        ),
                        "count_value": count,
                        "entry_name": entry_name,
                        "exit_name": exit_name,
                    }
                )
        return rows

    if parsed.get("format") == "two_tube":
        fallback_movement = (
            parsed.get("movement")
            or file_movement
            or class_movement_override
        )
        if not fallback_movement:
            return []
        lane_movements = {
            1: parsed.get("lane_1_movement") or fallback_movement,
            2: parsed.get("lane_2_movement") or fallback_movement,
        }
        rows = []
        for row in parsed.get("rows", []):
            for lane in (1, 2):
                movement = lane_movements[lane]
                entry_name, exit_name = _entry_exit_from_movement(
                    movement,
                    fallback_entry=parsed.get("entry_name"),
                    fallback_exit=parsed.get("exit_name"),
                )
                count_key = "lane_1" if lane == 1 else "lane_2"
                rows.append(
                    {
                        "interval_start": row.get("interval_start"),
                        "movement": movement,
                        "types": [],
                        "lane": lane,
                        "count_value": int(row.get(count_key) or 0),
                        "entry_name": entry_name,
                        "exit_name": exit_name,
                    }
                )
        return rows

    movement = file_movement or _movement_from_input_a(parsed.get("channel_a_desc")) or class_movement_override
    if not movement:
        return []
    rows = []
    for row in parsed.get("rows", []):
        entry_name, exit_name = _entry_exit_from_movement(
            movement, fallback_entry=site_name, fallback_exit=site_name
        )
        rows.append(
            {
                "interval_start": row.get("interval_start"),
                "movement": movement,
                "types": [],
                "lane": int(parsed.get("channel_a_lane") or 1),
                "count_value": int(row.get("channel_a") or 0),
                "entry_name": entry_name,
                "exit_name": exit_name,
                "payload": _mc_volume_row_payload(channel_b=row.get("channel_b")),
            }
        )
    return rows


def normalize_mc_transactions(
    parsed: dict[str, Any],
    *,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> list[UploadJobTrans]:
    """Typed normalize output for the persist layer."""
    return [
        mc_row_to_upload(row)
        for row in normalize_mc_txt_rows(
            parsed,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override,
        )
    ]


def _coerce_dt(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            return datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def _severity_rank(severity: str) -> int:
    level = str(severity or "").lower()
    if level == "error":
        return 2
    if level == "warning":
        return 1
    return 0


_COVERAGE_GAP_RE = re.compile(r"^Gap\s+\d+min:", re.IGNORECASE)
_INTERVAL_SEQUENCE_GAP_RE = re.compile(r"^Interval sequence gap\b", re.IGNORECASE)
_GAP_CLOCK_RANGE_RE = re.compile(
    r"^(?:Gap\s+\d+min:|Interval sequence gap of \d+min[^:]*:)\s*(\d{2}:\d{2})-(\d{2}:\d{2})",
    re.IGNORECASE,
)
_IMPORTED_GAP_SUMMARY_RE = re.compile(
    r"\bunexpected timestamp gap\b",
    re.IGNORECASE,
)


_CLASS_EXPECTED_FILE_HOURS = tuple(range(100, 2500, 100))


def _class_file_token_from_interval(interval_start: datetime) -> tuple[str, str]:
    """Map stored interval_start back to YYMMDD + HHMM tokens shown in class files."""
    probe = interval_start + timedelta(hours=1)
    if interval_start.hour == 23 and probe.hour == 0:
        return interval_start.strftime("%y%m%d"), "2400"
    return probe.strftime("%y%m%d"), probe.strftime("%H%M")


def _class_display_clock_from_file_token(hhmm: str) -> str:
    if hhmm == "2400":
        return "24:00"
    return f"{hhmm[:2]}:{hhmm[2:]}"


def _class_display_clock_from_interval(interval_start: datetime) -> str:
    """Operator-facing class hour (file time), offset +1h from interval_start."""
    _, hhmm = _class_file_token_from_interval(interval_start)
    return _class_display_clock_from_file_token(hhmm)


def _hourly_start_clock_label(interval_start: datetime) -> str:
    """Wall-clock label for the hour represented by interval_start."""
    return interval_start.strftime("%H:%M")


def _hourly_start_gap_range_end(block_end: datetime) -> str:
    """Exclusive end of a contiguous missing block on the interval_start axis."""
    next_hour = block_end + timedelta(hours=1)
    if block_end.hour == 23 and next_hour.date() != block_end.date():
        return "24:00"
    return next_hour.strftime("%H:%M")


def _format_gap_clock_label(interval_start: datetime, *, kind: str) -> str:
    if kind == _KIND_CLASS:
        return _hourly_start_clock_label(interval_start)
    return interval_start.strftime("%H:%M")


def _format_gap_range_label(start: datetime, end: datetime, *, kind: str) -> str:
    return f"{_format_gap_clock_label(start, kind=kind)}-{_format_gap_clock_label(end, kind=kind)}"


def _format_missing_hour_label(interval_start: datetime, *, kind: str) -> str:
    return _format_gap_clock_label(interval_start, kind=kind)


def _append_hourly_gap(
    *,
    gap_start: datetime,
    gap_end: datetime,
    kind: str,
    observed_hours: set[datetime],
    gap_messages: list[str],
    missing_hours: list[str],
) -> None:
    delta_seconds = int((gap_end - gap_start).total_seconds())
    if delta_seconds < 3600:
        return
    cursor = gap_start + (
        timedelta(hours=1) if gap_start in observed_hours else timedelta(0)
    )
    gap_missing: list[str] = []
    while cursor < gap_end:
        gap_missing.append(_format_missing_hour_label(cursor, kind=kind))
        cursor += timedelta(hours=1)
    if not gap_missing:
        return
    gap_messages.append(
        f"Gap {delta_seconds // 60}min: {_format_gap_range_label(gap_start, gap_end, kind=kind)}"
    )
    missing_hours.extend(gap_missing)


def _mc_class_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
) -> tuple[list[str], list[str], list[str]]:
    """
    Class files should include every hour from 01:00 through 24:00 (file tokens 0100-2400)
    for each calendar date present in the upload.
    """
    observed_intervals = sorted(
        {
            ts.replace(minute=0, second=0, microsecond=0)
            for row in parsed_rows
            for ts in [_coerce_dt(row.get("interval_start"))]
            if ts is not None
        }
    )
    if not observed_intervals:
        return [], [], []
    observed_interval_set = set(observed_intervals)
    day_cursor = observed_intervals[0].replace(hour=0, minute=0, second=0, microsecond=0)
    last_day = observed_intervals[-1].replace(hour=0, minute=0, second=0, microsecond=0)
    expected_sorted: list[datetime] = []
    while day_cursor <= last_day:
        expected_sorted.extend(day_cursor.replace(hour=hour) for hour in range(24))
        day_cursor += timedelta(days=1)

    missing_intervals = [ts for ts in expected_sorted if ts not in observed_interval_set]
    if not missing_intervals:
        return [], [], []

    gap_messages: list[str] = []
    missing_display: list[str] = []
    idx = 0
    while idx < len(missing_intervals):
        block_start = missing_intervals[idx]
        block_end = block_start
        next_idx = idx + 1
        while (
            next_idx < len(missing_intervals)
            and (missing_intervals[next_idx] - block_end).total_seconds() == 3600
        ):
            block_end = missing_intervals[next_idx]
            next_idx += 1

        block_end_exclusive = block_end + timedelta(hours=1)
        delta_seconds = int((block_end_exclusive - block_start).total_seconds())
        gap_messages.append(
            "Gap "
            f"{delta_seconds // 60}min: "
            f"{_hourly_start_clock_label(block_start)}-"
            f"{_hourly_start_gap_range_end(block_end)}"
        )

        cursor = block_start
        while cursor <= block_end:
            missing_display.append(_hourly_start_clock_label(cursor))
            cursor += timedelta(hours=1)
        idx = next_idx

    preview = ", ".join(missing_display[:12])
    extra = len(missing_display) - 12
    suffix = f" (+{extra} more)" if extra > 0 else ""
    missing_messages = [
        "Missing "
        f"{len(missing_display)} hourly start interval(s) within observed date range: "
        f"{preview}{suffix}"
    ]
    return gap_messages, missing_messages, missing_display


def _mc_volume_interval_coverage_issues(
    parsed_rows: list[dict[str, Any]],
    *,
    kind: str,
    interval_minutes: int = 60,
) -> tuple[list[str], list[str], list[str]]:
    """Detect gaps and missing intervals using unique timestamps at the file's step."""
    step_minutes = max(1, interval_minutes)
    unique_sorted = sorted(
        {
            ts.replace(second=0, microsecond=0)
            for row in parsed_rows
            for ts in [_coerce_dt(row.get("interval_start"))]
            if ts is not None
        }
    )
    if not unique_sorted:
        return [], [], []

    def _bucket_start(ts: datetime) -> datetime:
        total_minutes = ts.hour * 60 + ts.minute
        aligned = (total_minutes // step_minutes) * step_minutes
        return ts.replace(
            hour=aligned // 60,
            minute=aligned % 60,
            second=0,
            microsecond=0,
        )

    observed = {_bucket_start(ts) for ts in unique_sorted}
    day_cursor = unique_sorted[0].replace(hour=0, minute=0, second=0, microsecond=0)
    last_day = unique_sorted[-1].replace(hour=0, minute=0, second=0, microsecond=0)
    expected_sorted: list[datetime] = []
    while day_cursor <= last_day:
        minute = 0
        while minute < 24 * 60:
            expected_sorted.append(
                day_cursor.replace(hour=minute // 60, minute=minute % 60)
            )
            minute += step_minutes
        day_cursor += timedelta(days=1)

    missing_intervals = [ts for ts in expected_sorted if ts not in observed]
    step_seconds = step_minutes * 60
    interval_label = f"{step_minutes}-minute" if step_minutes != 60 else "hourly"

    gap_messages: list[str] = []
    missing_labels: list[str] = []
    idx = 0
    while idx < len(missing_intervals):
        block_start = missing_intervals[idx]
        block_end = block_start
        next_idx = idx + 1
        while (
            next_idx < len(missing_intervals)
            and (missing_intervals[next_idx] - block_end).total_seconds() == step_seconds
        ):
            block_end = missing_intervals[next_idx]
            next_idx += 1
        block_end_exclusive = block_end + timedelta(minutes=step_minutes)
        delta_seconds = int((block_end_exclusive - block_start).total_seconds())
        gap_messages.append(
            "Gap "
            f"{delta_seconds // 60}min: "
            f"{_hourly_start_clock_label(block_start)}-"
            f"{_hourly_start_gap_range_end(block_end)}"
        )
        cursor = block_start
        while cursor <= block_end:
            missing_labels.append(_format_missing_hour_label(cursor, kind=kind))
            cursor += timedelta(minutes=step_minutes)
        idx = next_idx

    missing_messages: list[str] = []
    if missing_labels:
        preview = ", ".join(missing_labels[:12])
        extra = len(missing_labels) - 12
        suffix = f" (+{extra} more)" if extra > 0 else ""
        missing_messages.append(
            f"Missing {len(missing_labels)} {interval_label} interval(s): {preview}{suffix}"
        )

    return gap_messages, missing_messages, missing_labels


def _mc_volume_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
    *,
    kind: str,
) -> tuple[list[str], list[str], list[str]]:
    """Backward-compatible wrapper for hourly volume coverage checks."""
    return _mc_volume_interval_coverage_issues(parsed_rows, kind=kind, interval_minutes=60)


def _mc_two_tube_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
) -> tuple[list[str], list[str], list[str]]:
    """PRN rows use end-time file tokens (0100-2400); reuse class coverage expectations."""
    return _mc_class_hourly_coverage_issues(parsed_rows)


def _mc_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
    *,
    kind: str,
    file_format: str | None = None,
    interval_minutes: int | None = None,
) -> tuple[list[str], list[str], list[str]]:
    if kind == _KIND_CLASS:
        return _mc_class_hourly_coverage_issues(parsed_rows)
    if file_format == "two_tube":
        return _mc_two_tube_hourly_coverage_issues(parsed_rows)
    step = max(1, int(interval_minutes or 60))
    return _mc_volume_interval_coverage_issues(
        parsed_rows,
        kind=kind,
        interval_minutes=step,
    )


_COVERAGE_GAP_DETAIL_RE = re.compile(
    r"^Gap\s+(\d+)min:\s*(.+)$",
    re.IGNORECASE,
)


def _parse_coverage_gap_ranges(gap_messages: list[str]) -> list[dict[str, Any]]:
    ranges: list[dict[str, Any]] = []
    for message in gap_messages:
        match = _COVERAGE_GAP_DETAIL_RE.match(str(message or "").strip())
        if not match:
            continue
        start_end = str(match.group(2) or "").split("-", 1)
        ranges.append(
            {
                "minutes": int(match.group(1)),
                "start": start_end[0].strip(),
                "end": start_end[1].strip() if len(start_end) > 1 else "",
            }
        )
    return ranges


def _should_skip_imported_coverage_warning(
    text: str,
    *,
    has_parsed_hourly_data: bool,
) -> bool:
    cleaned = str(text or "").strip()
    if not cleaned:
        return True
    lowered = cleaned.lower()
    if _IMPORTED_GAP_SUMMARY_RE.search(lowered):
        return True
    if "unexpected timestamp gap(s) detected" in lowered:
        return True
    # Row-order Gap warnings are superseded by hourly coverage analysis.
    if has_parsed_hourly_data and _COVERAGE_GAP_RE.match(cleaned):
        return True
    if has_parsed_hourly_data and _INTERVAL_SEQUENCE_GAP_RE.match(cleaned):
        return True
    return False


def _dedupe_gap_issue_messages(messages: list[str]) -> list[str]:
    if not messages:
        return []
    coverage = [msg for msg in messages if _COVERAGE_GAP_RE.match(str(msg or "").strip())]
    sequence = [
        msg for msg in messages
        if _INTERVAL_SEQUENCE_GAP_RE.match(str(msg or "").strip())
    ]
    other = [msg for msg in messages if msg not in coverage and msg not in sequence]
    preferred = coverage if coverage else sequence

    seen_ranges: set[str] = set()
    deduped: list[str] = []
    for msg in preferred:
        text = str(msg or "").strip()
        range_match = _GAP_CLOCK_RANGE_RE.match(text)
        key = f"{range_match.group(1)}-{range_match.group(2)}" if range_match else text.lower()
        if key in seen_ranges:
            continue
        seen_ranges.add(key)
        deduped.append(text)
    return deduped + [str(msg).strip() for msg in other if str(msg or "").strip()]


def _build_mc_validation_summary(
    *,
    status: str,
    issues: list[dict[str, str]],
    error_count: int,
    warning_count: int,
) -> str:
    if status == "pass":
        return "Validation passed: column mapping, timestamps, and values look consistent."

    parts: list[str] = []
    gap_count = sum(1 for issue in issues if issue["message"].lower().startswith("gap "))
    missing_hourly = next(
        (
            issue["message"]
            for issue in issues
            if issue["message"].lower().startswith("missing ")
            and "hourly interval" in issue["message"].lower()
        ),
        None,
    )
    if gap_count:
        parts.append(f"{gap_count} time gap{'s' if gap_count != 1 else ''}")
    if missing_hourly:
        parts.append(missing_hourly.split(":", 1)[0].strip())
    if error_count:
        parts.append(f"{error_count} error{'s' if error_count != 1 else ''}")
    if parts:
        return "; ".join(parts)
    if warning_count:
        return f"{warning_count} warning{'s' if warning_count != 1 else ''} detected"
    return "Validation completed with issues."


def _format_validation_row_label(row: dict[str, Any]) -> str:
    ts = _coerce_dt(row.get("interval_start"))
    ts_text = ts.strftime("%Y-%m-%d %H:%M:%S") if ts is not None else "unknown time"
    parts = [ts_text]
    movement = row.get("movement")
    if movement:
        parts.append(f"movement={movement}")
    lane = row.get("lane")
    if lane is not None:
        parts.append(f"lane={lane}")
    types = row.get("types")
    if isinstance(types, list) and types:
        parts.append(f"type={types[0]}")
    return ", ".join(parts)


def _format_issue_detail_line(message: str) -> str:
    text = str(message or "").strip()
    if not text:
        return ""
    arrow_match = re.match(
        r"^(Negative|Null|Non-numeric|High) count at (.+?) -> (.+)$",
        text,
        re.IGNORECASE,
    )
    if arrow_match:
        return f"{arrow_match.group(2).strip()} = {arrow_match.group(3).strip()}"
    null_match = re.match(r"^Null count at (.+)$", text, re.IGNORECASE)
    if null_match:
        return null_match.group(1).strip()
    duplicate_match = re.match(r"^Duplicate timestamp:\s*(.+)$", text, re.IGNORECASE)
    if duplicate_match:
        return duplicate_match.group(1).strip()
    missing_match = re.match(r"^Missing valid timestamp in row\s+(\d+)$", text, re.IGNORECASE)
    if missing_match:
        return f"Row {missing_match.group(1)}"
    return text


def _is_generic_row_count_summary(message: str) -> bool:
    lowered = str(message or "").lower()
    return bool(
        re.search(r"\d+\s+row\(s\)\s+have\s+(null|non-numeric|negative)", lowered)
        or re.search(r"\d+\s+row\(s\)\s+exceed threshold", lowered)
        or re.search(r"\d+\s+row\(s\)\s+are missing valid timestamps", lowered)
        or re.search(r"\d+\s+duplicate timestamp key\(s\) were detected", lowered)
    )


_MC_ISSUE_GROUP_RULES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("invalid_time", "Invalid Timestamps", ("invalid time token", "invalid timestamp detected", "invalid date/time")),
    ("not_on_interval", "Timestamps Not Aligned", ("not aligned to", "not on the hour")),
    ("duplicate_timestamps", "Duplicate Timestamps", ("duplicate timestamp",)),
    ("time_gaps", "Time Gaps", ("gap ",)),
    ("missing_intervals", "Missing Intervals", ("missing ", "hourly interval", "minute interval")),
    ("non_chronological", "Out of Order", ("non-chronological", "out of order")),
    ("non_numeric", "Non-Numeric Values", ("non-numeric count at", "non-numeric", "malformed count")),
    ("null_counts", "Null Counts", ("null count at",)),
    ("negative_values", "Negative Values", ("negative count at", "negative")),
    ("outside_survey", "Outside Survey Duration", ("outside survey",)),
    ("high_counts", "High Counts", ("high count at", "high count", "high hourly total")),
    ("source_format", "Source Format", ("missing event list", "missing site", "missing input a", "survey duration")),
    ("mapping", "Column Mapping", ("mapping", "invalid fhwa", "movement mapping", "lane mapping")),
)


def _classify_mc_issue_group(message: str) -> tuple[str, str]:
    lowered = str(message or "").lower()
    for key, label, terms in _MC_ISSUE_GROUP_RULES:
        if any(term in lowered for term in terms):
            return key, label
    return "other", "Other Issues"


def _extract_issue_sample(message: str) -> str:
    detail = _format_issue_detail_line(message)
    if detail and detail != str(message or "").strip():
        return detail
    text = str(message or "").strip()
    lowered = text.lower()
    if "invalid time token" in lowered:
        match = re.search(r"invalid time token[^:]*:\s*(\S+)", text, re.IGNORECASE)
        if match:
            return match.group(1)
    iso_matches = re.findall(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}", text)
    if iso_matches:
        return iso_matches[0].replace(" ", "T")
    if "interval(s):" in lowered:
        match = re.search(r"interval\(s\):\s*([^,(]+)", text, re.IGNORECASE)
        if match:
            return match.group(1).strip()
    clock_range = re.search(r"Gap\s+\d+min:\s*(\d{2}:\d{2})-(\d{2}:\d{2})", text, re.IGNORECASE)
    if clock_range:
        return f"{clock_range.group(1)}-{clock_range.group(2)}"
    if ":" in text:
        tail = text.rsplit(":", 1)[-1].strip()
        if tail and not tail.startswith("//"):
            return tail
    return text.split("\n", 1)[0].strip()


def _build_mc_issue_groups(issues: list[dict[str, str]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for issue in issues:
        severity = str(issue.get("severity") or "warning").lower()
        category = str(issue.get("category") or "general").lower()
        message = str(issue.get("message") or "").strip()
        if not message or _is_generic_row_count_summary(message):
            continue
        key, label = _classify_mc_issue_group(message)
        bucket_key = (key, category, severity)
        if bucket_key not in grouped:
            grouped[bucket_key] = {
                "key": key,
                "label": label,
                "category": category,
                "severity": severity,
                "count": 0,
                "samples": [],
                "messages": [],
                "message": message,
            }
        bucket = grouped[bucket_key]
        bucket["count"] += 1
        bucket["messages"].append(message)
        sample = _extract_issue_sample(message)
        if sample and sample not in bucket["samples"] and len(bucket["samples"]) < 12:
            bucket["samples"].append(sample)

    issue_groups: list[dict[str, Any]] = []
    for bucket in grouped.values():
        messages = list(bucket["messages"])
        if bucket["key"] == "time_gaps":
            messages = _dedupe_gap_issue_messages(messages)
        count = len(messages)
        label = bucket["label"]
        samples = [_extract_issue_sample(message) for message in messages]
        samples = [sample for sample in samples if sample]
        if count == 1:
            summary = messages[0]
        elif count > 1:
            preview = ", ".join(samples[:8])
            extra = count - min(count, len(samples[:8]))
            suffix = f" (+{extra} more)" if extra > 0 else ""
            summary = f"{count} {label.lower()}: {preview}{suffix}" if preview else f"{count} {label.lower()}"
        elif samples:
            summary = f"{label}: {samples[0]}"
        else:
            summary = bucket["message"]
        issue_groups.append({
            **bucket,
            "count": count,
            "samples": samples[:12],
            "messages": messages,
            "summary": summary,
            "details": [_format_issue_detail_line(item) for item in messages],
        })

    severity_rank = {"error": 2, "warning": 1}
    issue_groups.sort(
        key=lambda item: (
            -severity_rank.get(str(item.get("severity") or ""), 0),
            str(item.get("category") or ""),
            str(item.get("label") or ""),
        )
    )
    if any(group.get("key") == "time_gaps" and group.get("count", 0) > 0 for group in issue_groups):
        issue_groups = [group for group in issue_groups if group.get("key") != "missing_intervals"]
    return issue_groups


def build_mc_validation_report(
    parsed: dict[str, Any],
    normalized_rows: list[dict[str, Any]],
    *,
    validation_warnings: list[str] | None = None,
) -> dict[str, Any]:
    issues: list[dict[str, str]] = []
    seen: set[tuple[str, str, str]] = set()

    def add_issue(severity: str, category: str, message: str) -> None:
        sev = str(severity or "").lower()
        cat = str(category or "general").lower()
        msg = str(message or "").strip()
        if sev not in {"error", "warning"} or not msg:
            return
        key = (sev, cat, msg)
        if key in seen:
            return
        seen.add(key)
        issues.append({"severity": sev, "category": cat, "message": msg})

    def add_validator_message(message: str) -> None:
        text = str(message or "").strip()
        if not text:
            return

        severity = "warning"
        lowered = text.lower()
        if lowered.startswith("[error]"):
            severity = "error"
            text = text[len("[error]"):].strip()
            lowered = text.lower()
        elif lowered.startswith("[warning]"):
            severity = "warning"
            text = text[len("[warning]"):].strip()
            lowered = text.lower()

        category = "source"
        timestamp_terms = (
            "gap ",
            "non-chronological",
            "duplicate timestamp",
            "duplicate class row",
            "missing direction",
            "missing hourly interval",
            "missing ",
            "interval(s)",
            "timestamp not on the hour",
            "timestamp not aligned",
            "timestamp outside survey",
            "invalid date/time",
            "invalid time token",
            "invalid timestamp",
        )
        data_terms = (
            "count",
            "non-numeric",
            "malformed",
            "negative",
            "outside survey duration",
            "row time must be on the hour",
            "data row",
        )
        if any(term in lowered for term in timestamp_terms):
            category = "timestamps"
        elif any(term in lowered for term in data_terms):
            category = "values"

        add_issue(severity, category, text)

    kind = str(parsed.get("kind") or "").lower()
    parsed_rows = list(parsed.get("rows") or [])

    if kind == _KIND_CLASS:
        if not normalized_rows:
            add_issue("error", "column_mapping", "No normalized class rows were generated.")
        else:
            bad_types = False
            missing_movement = False
            for row in normalized_rows:
                types = row.get("types")
                movement = row.get("movement")
                if not movement:
                    missing_movement = True
                if not isinstance(types, list) or not types:
                    bad_types = True
                    continue
                for type_token in types:
                    token = str(type_token or "").strip().upper()
                    if not re.fullmatch(r"FHWA(?:[1-9]|1[0-3])", token):
                        bad_types = True
                        break
                if bad_types:
                    break
            if bad_types:
                add_issue("error", "column_mapping", "Class rows contain invalid FHWA class mapping values.")
            if missing_movement:
                add_issue("error", "column_mapping", "Class rows are missing movement mapping.")
    elif kind == _KIND_VOLUME:
        if not normalized_rows:
            add_issue("error", "column_mapping", "No normalized volume rows were generated.")
        else:
            invalid_lane = False
            unexpected_types = False
            for row in normalized_rows:
                lane = row.get("lane")
                if not isinstance(lane, int) or lane < 1:
                    invalid_lane = True
                types = row.get("types")
                if isinstance(types, list) and any(types):
                    unexpected_types = True
            if invalid_lane:
                add_issue("error", "column_mapping", "Volume rows have invalid lane mapping.")
            if unexpected_types:
                add_issue("warning", "column_mapping", "Volume rows unexpectedly include class type mapping.")
    else:
        add_issue("error", "column_mapping", "Unable to determine MetroCount file kind for validation checks.")

    null_count_values = 0
    negative_count_values = 0
    non_numeric_count_values = 0
    high_count_values = 0
    all_zero = bool(normalized_rows)
    for row in normalized_rows:
        value = row.get("count_value")
        label = _format_validation_row_label(row)
        if value is None:
            null_count_values += 1
            all_zero = False
            add_issue("error", "values", f"Null count at {label}")
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            non_numeric_count_values += 1
            all_zero = False
            add_issue("error", "values", f"Non-numeric count at {label} -> {value!r}")
            continue
        numeric = float(value)
        if numeric < 0:
            negative_count_values += 1
            count_text = str(int(numeric)) if numeric.is_integer() else str(numeric)
            add_issue("warning", "values", f"Negative count at {label} -> {count_text}")
        if numeric > 5000:
            high_count_values += 1
            count_text = str(int(numeric)) if numeric.is_integer() else str(numeric)
            add_issue("warning", "values", f"High count at {label} -> {count_text}")
        if numeric != 0:
            all_zero = False

    if all_zero:
        add_issue("warning", "values", "All normalized counts are zero.")

    missing_timestamps = 0
    duplicate_keys = 0
    timeline: list[datetime] = []
    seen_keys: set[tuple[str, str]] = set()
    seen_volume_keys: set[str] = set()

    if kind == _KIND_CLASS:
        for row_idx, row in enumerate(parsed_rows):
            ts = _coerce_dt(row.get("interval_start"))
            if ts is None:
                missing_timestamps += 1
                add_issue("error", "timestamps", f"Missing valid timestamp in row {row_idx + 1}")
                continue
            direction = str(row.get("direction") or "")
            key = (ts.isoformat(), direction)
            if key in seen_keys:
                duplicate_keys += 1
                add_issue("error", "timestamps", f"Duplicate timestamp: {ts.isoformat()}, direction={direction}")
            seen_keys.add(key)
            timeline.append(ts)
    else:
        for row_idx, row in enumerate(parsed_rows):
            ts = _coerce_dt(row.get("interval_start"))
            if ts is None:
                missing_timestamps += 1
                add_issue("error", "timestamps", f"Missing valid timestamp in row {row_idx + 1}")
                continue
            key = ts.isoformat()
            if key in seen_volume_keys:
                duplicate_keys += 1
                add_issue("error", "timestamps", f"Duplicate timestamp: {ts.isoformat()}")
            seen_volume_keys.add(key)
            timeline.append(ts)

    coverage_gap_messages, coverage_missing_messages, coverage_missing_labels = _mc_hourly_coverage_issues(
        parsed_rows,
        kind=kind,
        file_format=str(parsed.get("format") or "") or None,
        interval_minutes=int(parsed.get("interval_minutes") or 60) if kind == _KIND_VOLUME else None,
    )
    coverage_gap_ranges = _parse_coverage_gap_ranges(coverage_gap_messages)
    has_parsed_hourly_data = any(
        _coerce_dt(row.get("interval_start")) is not None for row in parsed_rows
    )
    for message in coverage_gap_messages:
        add_issue("warning", "timestamps", message)
    if not coverage_gap_messages:
        for message in coverage_missing_messages:
            add_issue("warning", "timestamps", message)

    for warning in validation_warnings or []:
        text = str(warning or "").strip()
        if not text:
            continue
        severity = "warning"
        if text.lower().startswith("[error]"):
            severity = "error"
            text = text[len("[error]"):].strip()
        elif text.lower().startswith("[warning]"):
            text = text[len("[warning]"):].strip()
        if _should_skip_imported_coverage_warning(text, has_parsed_hourly_data=has_parsed_hourly_data):
            continue
        if (
            coverage_gap_messages
            and text.lower().startswith("missing ")
            and "interval" in text.lower()
        ):
            continue
        add_validator_message(f"[{severity}] {text}")

    category_levels: dict[str, str] = {
        "column_mapping": "pass",
        "timestamps": "pass",
        "values": "pass",
        "source": "pass",
    }
    for issue in issues:
        category = issue["category"]
        severity = issue["severity"]
        current = category_levels.get(category, "pass")
        if _severity_rank(severity) > _severity_rank(current):
            category_levels[category] = severity

    error_count = sum(1 for issue in issues if issue["severity"] == "error")
    warning_count = sum(1 for issue in issues if issue["severity"] == "warning")
    status = "error" if error_count else ("warning" if warning_count else "pass")

    summary = _build_mc_validation_summary(
        status=status,
        issues=issues,
        error_count=error_count,
        warning_count=warning_count,
    )

    issues_sorted = sorted(issues, key=lambda issue: _severity_rank(issue["severity"]), reverse=True)
    issue_groups = _build_mc_issue_groups(issues_sorted)
    representative_messages = [
        {
            "severity": group["severity"],
            "category": group["category"],
            "message": group["summary"],
        }
        for group in issue_groups
    ]
    missing_data_count = (
        len(coverage_missing_labels)
        + len(coverage_gap_ranges)
        + null_count_values
        + non_numeric_count_values
    )
    issue_breakdown = [
        {
            "key": "missing_timestamps",
            "label": "Missing Timestamps",
            "count": missing_timestamps,
        },
        {
            "key": "missing_data",
            "label": "Missing Data",
            "count": missing_data_count,
        },
        {
            "key": "negative_values",
            "label": "Negative Values",
            "count": negative_count_values,
        },
        {
            "key": "duplicate_timestamps",
            "label": "Duplicate Timestamps",
            "count": duplicate_keys,
        },
    ]
    return {
        "status": status,
        "summary": summary,
        "error_count": error_count,
        "warning_count": warning_count,
        "checks": {
            "column_mapping": category_levels.get("column_mapping", "pass"),
            "timestamps": category_levels.get("timestamps", "pass"),
            "values": category_levels.get("values", "pass"),
            "source": category_levels.get("source", "pass"),
        },
        "messages": representative_messages,
        "issue_groups": issue_groups,
        "details": {
            "missing_interval_timestamps": coverage_missing_labels,
            "gap_ranges": coverage_gap_ranges,
            "time_gap_count": len(coverage_gap_ranges),
            "missing_interval_count": len(coverage_missing_labels),
            "duplicate_timestamp_count": duplicate_keys,
            "missing_timestamp_count": missing_timestamps,
            "missing_data_count": missing_data_count,
            "null_count_values": null_count_values,
            "negative_count_values": negative_count_values,
            "non_numeric_count_values": non_numeric_count_values,
            "high_count_values": high_count_values,
        },
        "issue_breakdown": issue_breakdown,
    }


def mc_validation_report_allows_db_save(report: dict[str, Any] | None) -> bool:
    """Files reaching process already passed schema pre-validation; always persist."""
    del report
    return True


def build_mc_process_result(
    path: str | Path,
    *,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> dict[str, Any] | None:
    parsed = parse_mc_txt_file(path)
    if not parsed:
        return None
    rows = normalize_mc_txt_rows(
        parsed,
        class_movement_pair=class_movement_pair,
        class_movement_override=class_movement_override,
    )
    kind = parsed.get("kind") or detect_mc_txt_kind(path)
    return {
        "kind": kind,
        "source_file": parsed.get("source_file") or Path(path).name,
        "site_name": parsed.get("site_name") or Path(path).stem,
        "row_count": len(rows),
        "raw_text": parsed.get("raw_text"),
        "meta": {k: v for k, v in parsed.items() if k != "rows"},
        "rows": rows,
    }


def process_mc_txt_file(
    path: str | Path,
    *,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> dict[str, Any] | None:
    return build_mc_process_result(
        path,
        class_movement_pair=class_movement_pair,
        class_movement_override=class_movement_override,
    )
