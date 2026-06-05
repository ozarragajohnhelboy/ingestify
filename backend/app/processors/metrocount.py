from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

if TYPE_CHECKING:
    from sqlalchemy.orm import Session
    from app.models.generator import DimJobTrans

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
_DATA_ROW_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}),(\d{2}:\d{2}),\s*(\d+),\s*(\d+)\s*$")
_CLASS_DATA_ROW_RE = re.compile(r"^(\d{6})\s+(\d{4})\s+([12])\s+((?:\d+\s+){12}\d+)\s*$")
_CLASS_DATA_ROW_STRICT_RE = re.compile(r"^(\d{6})\s+(\d{4})\s+([12])\s+((?:\d{4}\s+){12}\d{4})\s*$")
_TWO_TUBE_ROW_RE = re.compile(r"^(\d{2})\s+(\d{2})\s+2\s+(\d{4})\s+(\d+)\s+(\d+)\s*$")
_TWO_TUBE_HEADER_LINE1_RE = re.compile(r"\b\d{2}\s+\d{4}\s+\d{6}\s+2400\s+\d{6}\s+\d{4}\s+\d{2}\s+2\b")
_TWO_TUBE_HEADER_LINE2_RE = re.compile(r"^(?:\d{4}\s+){4,}24000000\s*$")
_TWO_TUBE_SITE_BOUND_RE = re.compile(r"\.([nesw]{2})\.", re.IGNORECASE)
_TWO_TUBE_TOWARD_MOVEMENT = {"N": "NT", "S": "ST", "E": "ET", "W": "WT"}
_EIGHT_DIGIT_TOKEN_RE = re.compile(r"\b([0-9]{8})\b")
_DT_FORMATS = ["%H:%M %A, %B %d, %Y", "%H:%M %A, %b %d, %Y"]


def _looks_like_two_tube_header(window: list[str]) -> bool:
    # Keep this loose: we only need enough structure to identify common PRN headers.
    sample = window[:6]
    has_first = any(_TWO_TUBE_HEADER_LINE1_RE.search(line) for line in sample)
    has_second = any(_TWO_TUBE_HEADER_LINE2_RE.match(line) for line in sample)
    return has_first and has_second


def _read_lines(path: str | Path) -> list[str]:
    raw_text = _read_text(path)
    return raw_text.splitlines() if raw_text is not None else []


def _read_text(path: str | Path) -> str | None:
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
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


def _parse_prn_dt(mmddyy: str, hhmm: str) -> datetime | None:
    """Map PRN end-time tokens (0100..2400) to interval_start (subtract one hour)."""
    try:
        base = datetime.strptime(mmddyy, "%m%d%y")
    except ValueError:
        return None
    if hhmm == "2400":
        return (base + timedelta(days=1)).replace(tzinfo=timezone.utc) - timedelta(hours=1)
    if len(hhmm) != 4 or not hhmm.isdigit():
        return None
    try:
        return (
            datetime.strptime(mmddyy + hhmm, "%m%d%y%H%M").replace(tzinfo=timezone.utc)
            - timedelta(hours=1)
        )
    except ValueError:
        return None


def _two_tube_date_token_from_header(header_line: str) -> str | None:
    """Return MMDDYY survey date from header (token immediately before 2400)."""
    tokens = header_line.split()
    for index, token in enumerate(tokens):
        if (
            re.fullmatch(r"\d{6}", token)
            and index + 1 < len(tokens)
            and tokens[index + 1] == "2400"
        ):
            return token
    return None


def _two_tube_lane_movements_from_site_label(
    site_label: str | None,
) -> tuple[str | None, str | None]:
    """Peek PRN site labels encode lane bounds as .XY. (e.g. .ew. -> ET lane 1, WT lane 2)."""
    match = _TWO_TUBE_SITE_BOUND_RE.search(str(site_label or ""))
    if not match:
        return None, None
    pair = match.group(1).upper()
    if len(pair) != 2:
        return None, None
    return (
        _TWO_TUBE_TOWARD_MOVEMENT.get(pair[0]),
        _TWO_TUBE_TOWARD_MOVEMENT.get(pair[1]),
    )


def _entry_exit_from_direction_token(token: str | None) -> tuple[str | None, str | None]:
    code_map = {"1": "N", "2": "E", "3": "S", "4": "W"}
    value = str(token or "").strip()
    if len(value) < 2:
        return None, None
    entry = code_map.get(value[0])
    exit_ = code_map.get(value[1])
    return entry, exit_


def _movement_from_direction_token(token: str | None) -> str | None:
    entry, exit_ = _entry_exit_from_direction_token(token)
    return _movement(entry, exit_)


def _movement_from_input_a(desc: str | None) -> str:
    text = (desc or "").strip().lower()
    if "north bound" in text or "northbound" in text:
        return "NT"
    if "south bound" in text or "southbound" in text:
        return "ST"
    if "east bound" in text or "eastbound" in text:
        return "ET"
    if "west bound" in text or "westbound" in text:
        return "WT"
    return "ST"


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
    if _looks_like_two_tube_header(window):
        return _KIND_VOLUME
    text = "\n".join(window).lower()
    if "metrocount traffic executive" in text or "event list report" in text:
        return _KIND_VOLUME
    if any(line.startswith("20") and "," in line for line in window):
        return _KIND_VOLUME
    if any(_TWO_TUBE_ROW_RE.match(line) for line in window):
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

    first_data_idx = next((idx for idx, line in enumerate(lines) if _TWO_TUBE_ROW_RE.match(line.strip())), len(lines))
    header_lines_raw = lines[:first_data_idx]

    header_line = non_empty[0]
    header_tokens = header_line.split()
    site_label = header_tokens[0] if header_tokens else None
    date_token = _two_tube_date_token_from_header(header_line)

    direction_token = None
    for token in _EIGHT_DIGIT_TOKEN_RE.findall(non_empty[1]):
        if any(ch in "1234" for ch in token[:2]):
            direction_token = token
            break

    lane_1_movement, lane_2_movement = _two_tube_lane_movements_from_site_label(site_label)
    movement = lane_1_movement or _movement_from_direction_token(direction_token)
    dir_entry, dir_exit = _entry_exit_from_direction_token(direction_token)
    entry_name, exit_name = _entry_exit_from_movement(
        movement,
        fallback_entry=dir_entry,
        fallback_exit=dir_exit,
    )

    rows: list[dict[str, Any]] = []
    for line in non_empty:
        match = _TWO_TUBE_ROW_RE.match(line)
        if not match:
            continue
        interval_start = _parse_prn_dt(date_token or "", match.group(3))
        if interval_start is None:
            continue
        lane_1 = max(0, int(match.group(4)))
        lane_2 = max(0, int(match.group(5)))
        rows.append(
            {
                "interval_start": interval_start,
                "time_str": match.group(3),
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
        "site_name": Path(path).stem,
        "site_label": site_label,
        "direction_token": direction_token,
        "lane_1_movement": lane_1_movement,
        "lane_2_movement": lane_2_movement,
        "movement": movement,
        "entry_name": entry_name,
        "exit_name": exit_name,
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
                "channel_a": max(0, int(float(match.group(3)))),
                "channel_b": max(0, int(float(match.group(4)))),
            }
        )

    if not rows:
        return None

    header_end = first_data_idx if first_data_idx is not None else len(lines)
    footer_start = (last_data_idx + 1) if last_data_idx is not None else len(lines)
    meta["header_lines_raw"] = lines[:header_end]
    meta["footer_lines_raw"] = lines[footer_start:] if header_complete else []
    meta["rows"] = rows
    return meta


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
    return {
        "kind": _KIND_CLASS,
        "source_file": Path(path).name,
        "site_name": Path(path).stem,
        "header_lines_raw": lines[:header_end],
        "footer_lines_raw": lines[footer_start:],
        "raw_text": raw_text,
        "rows": rows,
    }


def parse_mc_txt_file(path: str | Path) -> dict[str, Any] | None:
    kind = detect_mc_txt_kind(path)
    if kind == _KIND_CLASS:
        return parse_mc_class_txt_file(path)
    if kind == _KIND_VOLUME:
        parsed_two_tube = parse_mc_volume_two_tube_file(path)
        if parsed_two_tube is not None:
            return parsed_two_tube
        return parse_mc_volume_txt_file(path)
    return None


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
        _validate_volume_file(path, non_empty, errors, warnings)

    return errors, warnings, kind


def validate_mc_preupload_file(
    path: str | Path,
    *,
    original_filename: str | None = None,
) -> tuple[list[str], Literal["class", "volume"] | None]:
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

    parsed = parse_mc_txt_file(path)
    if not parsed:
        add_error("File could not be parsed for pre-upload validation")
        return deduped_errors, kind

    parsed_rows = list(parsed.get("rows") or [])
    if not parsed_rows:
        add_error("File has no data rows for upload")
        return deduped_errors, kind

    if not _parsed_rows_have_count_values(parsed, kind):
        add_error("File has completely empty count fields")

    return deduped_errors, kind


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
            if len(counts_tokens) == 13 and any(not re.fullmatch(r"\d{4}", token) for token in counts_tokens):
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
        counts = [int(value) for value in strict_match.group(4).split()]
        if any(val < 0 for val in counts):
            errors.append(f"Negative class counts at {date_token} {time_token} direction {direction_token}")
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


def _validate_volume_file(
    path: str | Path,
    non_empty_lines: list[str],
    errors: list[str],
    warnings: list[str],
) -> None:
    malformed_samples: list[str] = []

    if any(_TWO_TUBE_ROW_RE.match(line) for line in non_empty_lines):
        candidate_re = re.compile(r"^(\d{2})\s+(\d{2})\s+2\s+(\d{4})\s+(\S+)\s+(\S+)\s*$")
        for line in non_empty_lines:
            if line.startswith("*"):
                continue
            candidate = candidate_re.match(line)
            strict = _TWO_TUBE_ROW_RE.match(line)
            if candidate and not strict:
                lane1_token = candidate.group(4).strip()
                lane2_token = candidate.group(5).strip()
                if not lane1_token.isdigit() or not lane2_token.isdigit():
                    if len(malformed_samples) < 3:
                        malformed_samples.append(line)
        if malformed_samples:
            errors.append(
                "Non-numeric lane counts: "
                + " | ".join(malformed_samples)
            )

        parsed_two_tube = parse_mc_volume_two_tube_file(path)
        if not parsed_two_tube:
            errors.append("Unable to parse two-tube volume rows")
            return
        if not parsed_two_tube.get("movement"):
            errors.append("Two-tube volume header direction code is invalid")
        seen_times: set[datetime] = set()
        for row in parsed_two_tube.get("rows", []):
            ts = row.get("interval_start")
            if not isinstance(ts, datetime):
                errors.append("Two-tube volume row has invalid timestamp")
                continue
            if ts in seen_times:
                errors.append(f"Duplicate timestamp (two-tube): {ts.isoformat()}")
            seen_times.add(ts)
        return

    lower_text = "\n".join(non_empty_lines).lower()
    if "metrocount traffic executive" not in lower_text:
        errors.append("Missing MetroCount Traffic Executive header")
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
        if (not a_token.isdigit()) or (not b_token.isdigit()):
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
    if (
        (parsed.get("survey_start") is None or parsed.get("survey_end") is None)
        and (parsed.get("filter_start") is None or parsed.get("filter_end") is None)
    ):
        warnings.append("Volume file missing parseable Survey Duration")

    seen_times: set[datetime] = set()
    prev_ts: datetime | None = None
    survey_start = parsed.get("survey_start") or parsed.get("filter_start")
    survey_end = parsed.get("survey_end") or parsed.get("filter_end")
    for row in parsed.get("rows", []):
        ts = row.get("interval_start")
        if not isinstance(ts, datetime):
            errors.append("Invalid timestamp detected")
            continue
        if ts.minute != 0:
            errors.append(f"Timestamp not on the hour: {ts.isoformat()}")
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
            elif delta.total_seconds() != 3600:
                warnings.append(
                    f"Gap {int(delta.total_seconds() // 60)}min: "
                    f"{_format_gap_range_label(prev_ts, ts, kind=_KIND_VOLUME)}"
                )
        prev_ts = ts
        a_val = int(row.get("channel_a") or 0)
        b_val = int(row.get("channel_b") or 0)
        if a_val < 0 or b_val < 0:
            errors.append(f"Negative count at {ts.isoformat()}: A={a_val}, B={b_val}")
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
    first_token = re.split(r"[\s_-]+", stem, maxsplit=1)[0]
    if not first_token.isdigit():
        return None
    return str(int(first_token))


def extract_mc_loc_index_from_filename(filename: str) -> str | None:
    """Numeric site prefix in MetroCount filenames → dim_loc.loc_index (not project ID)."""
    site = extract_mc_site_id_from_filename(filename)
    if site is None:
        return None
    from app.services.alg_parity import parse_location_index

    return parse_location_index(site) or site.strip()


def _mc_filename_tokens(filename: str | None) -> list[str]:
    stem = Path(filename or "").stem.strip()
    if not stem:
        return []
    return [token for token in re.split(r"[\s_-]+", stem) if token]


def extract_mc_movement_from_filename(filename: str | None) -> str | None:
    parts = _mc_filename_tokens(filename)
    if len(parts) < 2:
        return None
    token = parts[1].strip().upper()
    # Accept N/S/E/W with optional digit (e.g. E2) or trailing B for bound suffix (e.g. EB, NB1)
    match = re.fullmatch(r"([NSEW])B?(\d+)?", token)
    if not match:
        return None
    direction = match.group(1)
    return {
        "N": "NT",
        "S": "ST",
        "E": "ET",
        "W": "WT",
    }.get(direction)


def extract_mc_lane_from_filename(filename: str | None) -> int | None:
    parts = _mc_filename_tokens(filename)
    if len(parts) < 2:
        return None
    token = parts[1].strip().upper()
    # Accept N/S/E/W with optional B suffix, then a lane digit (e.g. E2, EB2)
    match = re.fullmatch(r"[NSEW]B?(\d+)", token)
    if not match:
        return None
    try:
        lane = int(match.group(1))
    except ValueError:
        return None
    return lane if lane > 0 else None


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


def _json_ready(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(k): _json_ready(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_json_ready(v) for v in value]
    return value


_MC_SOURCE_HEADER_SKIP_KEYS = frozenset({"rows", "raw_text"})


def _mc_source_headers(parsed: dict[str, Any]) -> dict[str, Any]:
    # File-level metadata for row payloads; raw_text is stored once on dim_job_trans only.
    source_headers = {k: v for k, v in parsed.items() if k not in _MC_SOURCE_HEADER_SKIP_KEYS}
    return _json_ready(source_headers)


def normalize_mc_txt_rows(
    parsed: dict[str, Any],
    *,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> list[dict[str, Any]]:
    kind = parsed.get("kind")
    source_headers = _mc_source_headers(parsed)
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
            for class_idx, count_val in enumerate(row.get("class_counts") or [], start=1):
                count = max(0, int(count_val or 0))
                if not count:
                    continue
                entry_name, exit_name = _entry_exit_from_movement(
                    movement, fallback_entry=direction_str, fallback_exit=direction_str
                )
                rows.append(
                    {
                        "interval_start": row.get("interval_start"),
                        "movement": movement,
                        "types": [f"FHWA{class_idx}"],
                        # No bound in filename: lane remains unknown/null.
                        # Bound in filename: use directional lanes unless an explicit bound lane suffix exists (e.g. E1/E2).
                        "lane": file_lane if (file_movement and file_lane is not None) else (direction if file_movement else None),
                        "count_value": count,
                        "entry_name": entry_name,
                        "exit_name": exit_name,
                        "payload": {
                            "source_type": "mc_txt",
                            "direction": direction,
                            "class_number": class_idx,
                            "movement_pair": class_movement_pair,
                            "source_headers": source_headers,
                        },
                    }
                )
        return rows

    if parsed.get("format") == "two_tube":
        fallback_movement = parsed.get("movement") or "ST"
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
                        "count_value": max(0, int(row.get(count_key) or 0)),
                        "entry_name": entry_name,
                        "exit_name": exit_name,
                        "payload": {
                            "source_type": "mc_txt",
                            "format": "two_tube",
                            "time_str": row.get("time_str"),
                            "source_headers": source_headers,
                        },
                    }
                )
        return rows

    movement = file_movement or _movement_from_input_a(parsed.get("channel_a_desc")) or "ST"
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
                "count_value": max(0, int(row.get("channel_a") or 0)),
                "entry_name": entry_name,
                "exit_name": exit_name,
                "payload": {
                    "source_type": "mc_txt",
                    "date_str": row.get("date_str"),
                    "time_str": row.get("time_str"),
                    "channel": "A",
                    "channel_b": max(0, int(row.get("channel_b") or 0)),
                    "source_headers": source_headers,
                },
            }
        )
    return rows


def fill_missing_hourly_timestamps(
    rows: list[dict[str, Any]],
    *,
    kind: str | None = None,
) -> list[dict[str, Any]]:
    """
    MetroCount files are expected to have 24 hours of data at 1-hour intervals.
    If timestamps are missing, fill them with NULL placeholder rows so the frontend
    can detect and visualize gaps (missing data vs genuine zero values).
    """
    if not rows:
        return rows

    # Extract all timestamps and sort
    timestamps = []
    for row in rows:
        ts = row.get("interval_start")
        if isinstance(ts, datetime):
            timestamps.append(ts)
    
    if not timestamps:
        return rows

    timestamps.sort()
    start_time = timestamps[0]
    end_time = timestamps[-1]

    # Generate all expected hourly timestamps
    expected_timestamps = set()
    current = start_time
    while current <= end_time:
        expected_timestamps.add(current)
        current += timedelta(hours=1)

    # Find missing timestamps
    existing_timestamps = set(timestamps)
    missing_timestamps = expected_timestamps - existing_timestamps

    if not missing_timestamps:
        return rows

    # Group rows by timestamp to get template data
    rows_by_timestamp = {}
    for row in rows:
        ts = row.get("interval_start")
        if isinstance(ts, datetime):
            if ts not in rows_by_timestamp:
                rows_by_timestamp[ts] = []
            rows_by_timestamp[ts].append(row)

    # Use first row as template for structure
    template_row = rows[0]
    
    # Create placeholder rows for missing timestamps
    filled_rows = list(rows)
    for missing_ts in sorted(missing_timestamps):
        placeholder = {
            "interval_start": missing_ts,
            "movement": template_row.get("movement"),
            "types": template_row.get("types"),
            "lane": template_row.get("lane"),
            "count_value": None,  # NULL to indicate missing data
            "entry_name": template_row.get("entry_name"),
            "exit_name": template_row.get("exit_name"),
            "payload": {
                **(template_row.get("payload") or {}),
                "missing_timestamp": True,  # Flag to indicate this is synthesized
            },
        }
        filled_rows.append(placeholder)

    # Sort by timestamp for consistent ordering
    filled_rows.sort(key=lambda r: r.get("interval_start") or datetime.min)
    return filled_rows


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
) -> tuple[list[str], list[str]]:
    """
    Class files should include every hour from 01:00 through 24:00 (file tokens 0100-2400)
    for each calendar date present in the upload.
    """
    observed_intervals: set[datetime] = set()
    observed_file_hours: dict[str, set[int]] = {}

    for row in parsed_rows:
        ts = _coerce_dt(row.get("interval_start"))
        if ts is None:
            continue
        observed_intervals.add(ts)
        date_token, hhmm = _class_file_token_from_interval(ts)
        observed_file_hours.setdefault(date_token, set()).add(int(hhmm))

    if not observed_file_hours:
        return [], []

    expected_sorted: list[datetime] = []
    for date_token in sorted(observed_file_hours):
        max_hour = max(observed_file_hours[date_token])
        for hour in _CLASS_EXPECTED_FILE_HOURS:
            if hour < 100 or hour > max_hour:
                continue
            ts = _parse_class_dt(date_token, f"{hour:04d}")
            if ts is not None:
                expected_sorted.append(ts)

    missing_intervals = [ts for ts in expected_sorted if ts not in observed_intervals]
    if not missing_intervals:
        return [], []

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
    return gap_messages, missing_messages


def _mc_volume_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
    *,
    kind: str,
) -> tuple[list[str], list[str]]:
    """Detect gaps and missing hours using unique hourly timestamps (not per-direction rows)."""
    unique_sorted: list[datetime] = []
    seen: set[datetime] = set()
    for row in parsed_rows:
        ts = _coerce_dt(row.get("interval_start"))
        if ts is None or ts in seen:
            continue
        seen.add(ts)
        unique_sorted.append(ts)
    unique_sorted.sort()
    observed_hours = set(unique_sorted)

    gap_messages: list[str] = []
    missing_hours: list[str] = []

    if unique_sorted:
        first = unique_sorted[0]
        day_start = first.replace(hour=0, minute=0, second=0, microsecond=0)
        _append_hourly_gap(
            gap_start=day_start,
            gap_end=first,
            kind=kind,
            observed_hours=observed_hours,
            gap_messages=gap_messages,
            missing_hours=missing_hours,
        )

    for index in range(1, len(unique_sorted)):
        prev = unique_sorted[index - 1]
        curr = unique_sorted[index]
        _append_hourly_gap(
            gap_start=prev,
            gap_end=curr,
            kind=kind,
            observed_hours=observed_hours,
            gap_messages=gap_messages,
            missing_hours=missing_hours,
        )

    missing_messages: list[str] = []
    if missing_hours:
        preview = ", ".join(missing_hours[:12])
        extra = len(missing_hours) - 12
        suffix = f" (+{extra} more)" if extra > 0 else ""
        missing_messages.append(
            f"Missing {len(missing_hours)} hourly interval(s): {preview}{suffix}"
        )

    return gap_messages, missing_messages


def _mc_two_tube_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
) -> tuple[list[str], list[str]]:
    """PRN rows use end-time file tokens (0100-2400); reuse class coverage expectations."""
    return _mc_class_hourly_coverage_issues(parsed_rows)


def _mc_hourly_coverage_issues(
    parsed_rows: list[dict[str, Any]],
    *,
    kind: str,
    file_format: str | None = None,
) -> tuple[list[str], list[str]]:
    if kind == _KIND_CLASS:
        return _mc_class_hourly_coverage_issues(parsed_rows)
    if file_format == "two_tube":
        return _mc_two_tube_hourly_coverage_issues(parsed_rows)
    return _mc_volume_hourly_coverage_issues(parsed_rows, kind=kind)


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
    return False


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
            "timestamp not on the hour",
            "timestamp outside survey",
            "invalid date/time",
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
        if value is None:
            null_count_values += 1
            all_zero = False
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            non_numeric_count_values += 1
            all_zero = False
            continue
        numeric = float(value)
        if numeric < 0:
            negative_count_values += 1
        if numeric > 5000:
            high_count_values += 1
        if numeric != 0:
            all_zero = False

    if null_count_values:
        add_issue("error", "values", f"{null_count_values} row(s) have null count values.")
    if non_numeric_count_values:
        add_issue("error", "values", f"{non_numeric_count_values} row(s) have non-numeric count values.")
    if negative_count_values:
        add_issue("error", "values", f"{negative_count_values} row(s) have negative counts.")
    if high_count_values:
        add_issue("warning", "values", f"{high_count_values} row(s) exceed threshold (>5000).")
    if all_zero:
        add_issue("warning", "values", "All normalized counts are zero.")

    missing_timestamps = 0
    duplicate_keys = 0
    timeline: list[datetime] = []
    seen_keys: set[tuple[str, str]] = set()
    seen_volume_keys: set[str] = set()

    if kind == _KIND_CLASS:
        for row in parsed_rows:
            ts = _coerce_dt(row.get("interval_start"))
            if ts is None:
                missing_timestamps += 1
                continue
            direction = str(row.get("direction") or "")
            key = (ts.isoformat(), direction)
            if key in seen_keys:
                duplicate_keys += 1
            seen_keys.add(key)
            timeline.append(ts)
    else:
        for row in parsed_rows:
            ts = _coerce_dt(row.get("interval_start"))
            if ts is None:
                missing_timestamps += 1
                continue
            key = ts.isoformat()
            if key in seen_volume_keys:
                duplicate_keys += 1
            seen_volume_keys.add(key)
            timeline.append(ts)

    if missing_timestamps:
        add_issue("error", "timestamps", f"{missing_timestamps} row(s) are missing valid timestamps.")
    if duplicate_keys:
        add_issue("error", "timestamps", f"{duplicate_keys} duplicate timestamp key(s) were detected.")

    coverage_gap_messages, coverage_missing_messages = _mc_hourly_coverage_issues(
        parsed_rows,
        kind=kind,
        file_format=str(parsed.get("format") or "") or None,
    )
    has_parsed_hourly_data = any(
        _coerce_dt(row.get("interval_start")) is not None for row in parsed_rows
    )
    for message in coverage_gap_messages:
        add_issue("warning", "timestamps", message)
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
        "messages": issues_sorted[:16],
    }


def mc_validation_report_allows_db_save(report: dict[str, Any] | None) -> bool:
    """Post-upload validation (validation 2) must pass before persisting counts."""
    return str((report or {}).get("status") or "").lower() == "pass"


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
        "meta": {k: v for k, v in parsed.items() if k != "rows"},
        "rows": rows,
    }


def ingest_mc_txt_rows(
    db: "Session",
    *,
    dim: "DimJobTrans",
    source: dict,
    parsed: dict,
) -> int:
    from app.services import job_trans_store

    object_name = source.get("object_name") or parsed.get("source_file")
    dim_payload = {
        "kind": _KIND_VOLUME,
        "format": parsed.get("format") or "standard",
        "site_id": parsed.get("site_id"),
        "site_name": parsed.get("site_name"),
        "channel_a_desc": parsed.get("channel_a_desc"),
        "channel_b_desc": parsed.get("channel_b_desc"),
        "direction_token": parsed.get("direction_token"),
        "filter_start": parsed.get("filter_start").isoformat() if parsed.get("filter_start") else None,
        "filter_end": parsed.get("filter_end").isoformat() if parsed.get("filter_end") else None,
        "header_lines_raw": parsed.get("header_lines_raw"),
        "footer_lines_raw": parsed.get("footer_lines_raw"),
        "raw_text": parsed.get("raw_text"),
        "interval_count": len(parsed.get("rows", [])),
        "content_hash": source.get("object_etag"),
    }
    dim.file_name = Path(object_name).name if object_name else dim.file_name
    dim.object_name = object_name
    dim.object_etag = source.get("object_etag")
    dim.file_size_bytes = source.get("file_size_bytes")
    dim.capture_date = parsed.get("filter_start")
    dim.parsing_method = "metrocount_txt_volume"
    dim.status = "downloaded"
    dim._payload_set("ingest_status", "downloaded")
    dim.parse_date = datetime.now(timezone.utc)
    dim.payload = {**(dim.payload or {}), **dim_payload}

    normalized = normalize_mc_txt_rows({**parsed, "kind": _KIND_VOLUME, "source_file": object_name})
    filled_rows = fill_missing_hourly_timestamps(normalized, kind=_KIND_VOLUME)

    site_name = parsed.get("site_name") or Path(object_name or "").stem
    loc_id, loc_index = job_trans_store.ensure_mc_loc_id_for_file(
        db, dim=dim, filename=object_name or "", site_name=site_name
    )
    if loc_index:
        dim._payload_set("location_id", loc_index)
        dim._payload_set("loc_index", loc_index)
    if loc_id:
        dim._payload_set("loc_id", str(loc_id))
    return job_trans_store.insert_mc_txt_transactions(
        db,
        dim=dim,
        rows=filled_rows,
        loc_id=loc_id,
    )


def ingest_mc_class_txt_rows(
    db: "Session",
    *,
    dim: "DimJobTrans",
    source: dict,
    parsed: dict,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> int:
    from app.services import job_trans_store

    object_name = source.get("object_name") or parsed.get("source_file")
    site_name = parsed.get("site_name") or Path(object_name).stem
    dim_payload = {
        "kind": _KIND_CLASS,
        "site_name": site_name,
        "header_lines_raw": parsed.get("header_lines_raw"),
        "footer_lines_raw": parsed.get("footer_lines_raw"),
        "raw_text": parsed.get("raw_text"),
        "interval_count": len(parsed.get("rows", [])),
        "content_hash": source.get("object_etag"),
    }
    capture_date = parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None
    dim.file_name = Path(object_name).name if object_name else dim.file_name
    dim.object_name = object_name
    dim.object_etag = source.get("object_etag")
    dim.file_size_bytes = source.get("file_size_bytes")
    dim.capture_date = capture_date
    dim.parsing_method = "metrocount_txt_class"
    dim.status = "downloaded"
    dim._payload_set("ingest_status", "downloaded")
    dim.parse_date = datetime.now(timezone.utc)
    dim.payload = {**(dim.payload or {}), **dim_payload}

    normalized = normalize_mc_txt_rows(
        {**parsed, "kind": _KIND_CLASS, "site_name": site_name, "source_file": object_name},
        class_movement_pair=class_movement_pair,
        class_movement_override=class_movement_override,
    )
    filled_rows = fill_missing_hourly_timestamps(normalized, kind=_KIND_CLASS)

    loc_id, loc_index = job_trans_store.ensure_mc_loc_id_for_file(
        db, dim=dim, filename=object_name or "", site_name=site_name
    )
    if loc_index:
        dim._payload_set("location_id", loc_index)
        dim._payload_set("loc_index", loc_index)
    if loc_id:
        dim._payload_set("loc_id", str(loc_id))
    return job_trans_store.insert_mc_txt_transactions(
        db,
        dim=dim,
        rows=filled_rows,
        loc_id=loc_id,
    )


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
