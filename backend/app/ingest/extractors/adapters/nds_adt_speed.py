"""NDS ADT Speed/Class/Volume template.

Workbook layout (New Speed / Class templates):
- SPD*: multi-row speed-bin headers per direction + HOURLY / 15-MINUTE BREAKDOWN
- CLS*: FHWA #1..#13 class headers per direction + HOURLY / 15-MINUTE BREAKDOWN
- VOL*: 15-Minutes Interval NB/SB/EB/WB (+ derivable Hourly / Daily Totals)
- MPH: hidden Input Data (cols A-I) with per-vehicle Date/Time, Lane, Speed

When MPH Input Data is present, only per-vehicle Speed Observation rows from that
sheet are plotted. SPD/VOL/CLS and any 15-min volume rollups are derived from the
same MPH vehicles and must not be written to the DB. Otherwise fall back to
15-minute SPD/CLS bins + VOL directions (hourly/stats skipped). Class+Volume
workbooks with no MPH sheet use that CLS/VOL 15-minute path only.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from app.count_data.lookups import (
    is_aggregate_movement_label,
    movement_token_from_text,
    sync_obs_movement,
)
from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code

_DIR_LABELS = {
    "EASTBOUND": "EB",
    "WESTBOUND": "WB",
    "NORTHBOUND": "NB",
    "SOUTHBOUND": "SB",
    "EAST BOUND": "EB",
    "WEST BOUND": "WB",
    "NORTH BOUND": "NB",
    "SOUTH BOUND": "SB",
    "EB": "EB",
    "WB": "WB",
    "NB": "NB",
    "SB": "SB",
}
_DIR_HEADERS = set(_DIR_LABELS)
_VOLUME_DIRS = ("NB", "SB", "EB", "WB")
_STOP_SPEED_ROW = re.compile(
    r"^(totals?|% of totals?|statistics|peak hour|peak volume|direction|percentiles)\b",
    re.I,
)
_CLASS_STOP_ROW = re.compile(
    r"^(totals?|%|am volumes|pm volumes|am peak|pm peak|peak|statistics|"
    r"direction|classification definitions|all classes|volume|percentiles)\b",
    re.I,
)
_HOURLY_LABEL = re.compile(r"hourly", re.I)
_FIFTEEN_LABEL = re.compile(r"15[\s\-]*minute", re.I)
_HASH_CLASS_RE = re.compile(r"^#\s*(\d{1,2})(?:_\d+)?$", re.I)
_PROJECT_RE = re.compile(r"(?:[A-Za-z]+)?(\d{2})[_-](\d{6})(?:[_-](\d{1,4}))?", re.I)
_HEADER_SUFFIX_RE = re.compile(r"_\d+$")
_KIND_HEADERS = {
    "SPEED": "speed",
    "VOLUME": "volume",
    "CLASSIFICATION": "class",
}


def _header_token(value: Any) -> str:
    """Normalize reader-deduped headers (TIME_1 ΓåÆ TIME, NB_2 ΓåÆ NB)."""
    text = _norm_upper(value)
    return _HEADER_SUFFIX_RE.sub("", text)


def _cells(row: list[Any]) -> list[Any]:
    return list(row or [])


def _norm(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _norm_upper(value: Any) -> str:
    return _norm(value).upper()


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _sheet_kind(sheet: TableSheet) -> str | None:
    if is_mph_sheet_name(sheet.name):
        return "mph"
    matrix = _sheet_matrix(sheet)
    for row in matrix[:12]:
        cells = [_norm_upper(c) for c in row if _norm(c)]
        if not cells:
            continue
        head = cells[0]
        for label, kind in _KIND_HEADERS.items():
            if head == label or head.startswith(label):
                return kind
    name = _norm_upper(sheet.name)
    if name.startswith("SPD") or "SPEED" in name:
        return "speed"
    if name.startswith("CLS") or "CLASS" in name:
        return "class"
    if name.startswith("VOL") or "VOLUME" in name:
        return "volume"
    return None


def _study_date(matrix: list[list[Any]]) -> date | None:
    for row in matrix[:20]:
        cells = _cells(row)
        for idx, cell in enumerate(cells):
            if _norm_upper(cell).rstrip(":") != "DATE":
                continue
            for value in cells[idx + 1 : idx + 4]:
                parsed = _parse_ts(value)
                if parsed is not None and parsed.year > 1971:
                    return parsed.date()
    for row in matrix[:20]:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971 and parsed.time() == time.min:
                return parsed.date()
    return None


def _project_from_matrix(matrix: list[list[Any]], *, filename: str, project_hint: str | None) -> str | None:
    hint = parse_project_code(project_hint) or parse_project_code(filename)
    for row in matrix[:20]:
        cells = _cells(row)
        for idx, cell in enumerate(cells):
            label = _norm_upper(cell).rstrip(":")
            if label not in {"PROJECT #", "PROJECT#", "PROJECT ID", "PROJECT"}:
                continue
            for value in cells[idx + 1 : idx + 3]:
                text = _norm(value)
                if not text:
                    continue
                match = _PROJECT_RE.search(text.replace(" ", ""))
                if match:
                    yy, body, loc = match.groups()
                    code = f"{yy}-{body}"
                    return parse_project_code(f"{code}-{loc}" if loc else code) or code
                parsed = parse_project_code(text)
                if parsed and re.search(r"^\d{2}-\d{6}", parsed):
                    return parsed
    return hint


def _location_from_matrix(matrix: list[list[Any]]) -> str | None:
    for row in matrix[1:8]:
        cells = [_norm(c) for c in row if _norm(c)]
        if not cells:
            continue
        head = cells[0].upper()
        if head in {"SPEED", "VOLUME", "CLASSIFICATION", "PREPARED BY NATIONAL DATA & SURVEYING SERVICES"}:
            continue
        if head.startswith("DAY") or head.startswith("DATE") or head.startswith("CITY"):
            continue
        if len(cells[0]) >= 8:
            return cells[0]
    return None


def _as_number(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    text = _norm(value).replace(",", "")
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _bin_label(lower: Any, upper: Any) -> str | None:
    lo = _as_number(lower)
    hi = _as_number(upper)
    if lo is None or hi is None:
        return None
    lo_i, hi_i = int(lo), int(hi)
    if hi_i >= 99:
        return f"{lo_i}+"
    return f"{lo_i}-{hi_i}"


def _approach_header(cell: Any) -> str | None:
    """NB/SB/EB/WB from ``NB``, ``NORTHBOUND``, or ``North Bound`` (reader suffix stripped)."""
    token = _direction_token(_header_token(cell))
    if token in _VOLUME_DIRS:
        return token
    return None


def _leading_label(row: list[Any]) -> str:
    """First text label in a row, skipping the clock cell."""
    for cell in row[:4]:
        if _parse_time_only(cell) is not None:
            continue
        text = _norm(cell)
        if text:
            return text
    return ""


def _direction_token(label: Any) -> str | None:
    key = _norm_upper(label)
    if not key or is_aggregate_movement_label(key):
        return None
    if key in _DIR_LABELS:
        return _DIR_LABELS[key]
    return movement_token_from_text(key)


def _col_idx(headers: list[str], *names: str) -> int | None:
    wanted = {n.upper() for n in names}
    for idx, header in enumerate(headers):
        if header in wanted:
            return idx
    return None


def _parse_excel_serial(raw: Any) -> datetime | None:
    """Excel day serial (e.g. 46105.00396) ΓåÆ naive datetime."""
    try:
        serial = float(raw)
    except (TypeError, ValueError):
        return None
    if serial < 20000 or serial > 80000:
        return None
    # Excel's day 0 is 1899-12-30 for the Windows serial system openpyxl uses.
    base = datetime(1899, 12, 30)
    whole = int(serial)
    fraction = serial - whole
    return base + timedelta(days=whole, seconds=round(fraction * 86400))


def _mph_vehicle_timestamp(row: list[Any], cols: dict[str, int | None]) -> datetime | None:
    dt_col = cols.get("datetime")
    if dt_col is not None and dt_col < len(row):
        parsed = _parse_ts(row[dt_col])
        if parsed is not None and parsed.year > 1971:
            # Prefer full date+time; ignore pure date-only when Time Stamp exists.
            if parsed.time() != time.min or cols.get("stamp") is None:
                return parsed.replace(microsecond=0)

    stamp_col = cols.get("stamp")
    if stamp_col is not None and stamp_col < len(row):
        parsed = _parse_excel_serial(row[stamp_col]) or _parse_ts(row[stamp_col])
        if parsed is not None and parsed.year > 1971:
            return parsed.replace(microsecond=0)

    date_col = cols.get("date")
    time_col = cols.get("time")
    day: date | None = None
    if date_col is not None and date_col < len(row):
        parsed = _parse_ts(row[date_col]) or _parse_excel_serial(row[date_col])
        if parsed is not None and parsed.year > 1971:
            day = parsed.date()
    clock = _parse_time_only(row[time_col]) if time_col is not None and time_col < len(row) else None
    if day is not None and clock is not None:
        return datetime.combine(day, clock.replace(microsecond=0))
    return None


def _find_mph_input_layout(matrix: list[list[Any]]) -> dict[str, Any] | None:
    """Locate MPH 'Input Data' header row; map Lane/Speed (+ timestamp) columns."""
    for idx, row in enumerate(matrix[:40]):
        headers = [_header_token(c) for c in row[:9]]
        lane_col = _col_idx(headers, "LANE")
        speed_col = _col_idx(headers, "SPEED")
        if lane_col is None or speed_col is None:
            continue
        return {
            "header_idx": idx,
            "cols": {
                "stamp": _col_idx(headers, "TIME STAMP", "TIMESTAMP"),
                "datetime": _col_idx(headers, "DATE/TIME", "DATETIME", "DATE TIME"),
                "time": _col_idx(headers, "TIME"),
                "lane": lane_col,
                "speed": speed_col,
                "date": _col_idx(headers, "DATE"),
            },
        }
    return None


def _harvest_metadata_from_sheets(
    sheets: list[TableSheet],
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> None:
    """Fill study date / project / location from SPD/VOL/CLS preamble when MPH is primary."""
    for sheet in sheets:
        kind = _sheet_kind(sheet)
        if kind not in {"speed", "volume", "class"}:
            continue
        matrix = _sheet_matrix(sheet)
        if meta.study_date is None:
            study_date = _study_date(matrix)
            if study_date is not None:
                meta.study_date = datetime.combine(study_date, time.min)
        if meta.project_id is None:
            meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
        if meta.location_on is None:
            meta.location_on = _location_from_matrix(matrix)


def _extract_mph_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    """Per-vehicle rows from MPH Input Data. Each row is one vehicle."""
    matrix = _sheet_matrix(sheet)
    layout = _find_mph_input_layout(matrix)
    if not layout:
        return []

    cols: dict[str, int | None] = layout["cols"]
    if meta.project_id is None:
        meta.project_id = parse_project_code(project_hint) or parse_project_code(source_file)
    meta.interval_min = 15

    observations: list[Observation] = []

    for row in matrix[layout["header_idx"] + 1 :]:
        cells = _cells(row)
        if not any(_norm(c) for c in cells[:9]):
            continue
        lane_raw = cells[cols["lane"]] if cols["lane"] is not None and cols["lane"] < len(cells) else None
        direction = _direction_token(lane_raw)
        speed_raw = cells[cols["speed"]] if cols["speed"] is not None and cols["speed"] < len(cells) else None
        speed_val = _dec(speed_raw)
        if direction is None or not is_present_obs_value(speed_val):
            continue
        vehicle_ts = _mph_vehicle_timestamp(cells, cols)
        if vehicle_ts is None:
            continue
        if meta.study_date is None:
            meta.study_date = datetime.combine(vehicle_ts.date(), time.min)

        lane_label = _norm(lane_raw) or None
        obs = Observation(
            obs_timestamp=vehicle_ts,
            metric="Speed Observation",
            value=speed_val,
            direction=direction,
            movement=direction,
            lane=lane_label,
            dimensions={"vehicle_count": 1},
            worksheet=sheet.name,
            source_file=source_file,
        )
        sync_obs_movement(obs)
        observations.append(obs)
    return observations


def _bin_label_text(cell: Any) -> str:
    return re.sub(r"_\d+$", "", " ".join(str(cell or "").split()))


def _speed_mph_for_bin(label: str) -> float | None:
    from app.ingest.extractors.adapters.nds_average_daily import speed_upper_bound

    return speed_upper_bound(label)


def _direction_on_row(row: list[Any]) -> str | None:
    for cell in row:
        token = _approach_header(cell)
        if token:
            return token
    return None


def _find_range_speed_layout(matrix: list[list[Any]]) -> dict[str, Any] | None:
    """Old Special Speed template: ``North Bound`` above ``< 15``, ``15 - 19``, ``70 +``."""
    for idx, row in enumerate(matrix[:45]):
        parsed: list[tuple[int, str, float]] = []
        for col, cell in enumerate(row):
            label = _bin_label_text(cell)
            if not label or label.lower().startswith("col"):
                continue
            bound = _speed_mph_for_bin(label)
            if bound is None:
                continue
            parsed.append((col, label, bound))
        if len(parsed) < 3:
            continue
        direction = _direction_on_row(matrix[idx - 1]) if idx else None
        if direction is None:
            direction = _direction_on_row(row)
        if direction is None:
            continue
        columns = [(col, direction, label, bound) for col, label, bound in parsed]
        return {"header_idx": idx, "start_idx": idx, "columns": columns, "ranged": True}
    return None


def _find_speed_layout(matrix: list[list[Any]]) -> dict[str, Any] | None:
    for idx, row in enumerate(matrix[:40]):
        cells = [_norm_upper(c) for c in row]
        dir_hits = [c for c in cells if c in _DIR_HEADERS]
        if len(dir_hits) < 1:
            continue
        # Bound rows: prefer two numeric rows immediately below the direction labels.
        lower_idx = idx + 1
        upper_idx = idx + 2
        if upper_idx >= len(matrix):
            continue
        lower = matrix[lower_idx]
        upper = matrix[upper_idx]
        numeric_cols = 0
        for col in range(min(len(lower), len(upper))):
            if _bin_label(lower[col] if col < len(lower) else None, upper[col] if col < len(upper) else None):
                numeric_cols += 1
        if numeric_cols < 3:
            continue

        columns: list[tuple[int, str, str]] = []
        active_dir: str | None = None
        width = max(len(row), len(lower), len(upper))
        for col in range(width):
            label = _norm_upper(row[col] if col < len(row) else None)
            if label in _DIR_HEADERS:
                active_dir = _direction_token(label)
            elif label in {"TOTAL", "TOTALS"} or is_aggregate_movement_label(label):
                active_dir = None
                continue
            elif label in {"TIME"}:
                continue
            if not active_dir:
                continue
            # Reader fills merged cells with col_1/col_2 placeholders ΓÇö still bins.
            if label.startswith("COL"):
                pass
            bin_name = _bin_label(
                lower[col] if col < len(lower) else None,
                upper[col] if col < len(upper) else None,
            )
            if not bin_name:
                continue
            columns.append((col, active_dir, bin_name))
        if columns:
            return {"header_idx": idx, "bound_upper_idx": upper_idx, "columns": columns}
    return None


def _row_time(row: list[Any]) -> time | None:
    for cell in row[:4]:
        parsed = _parse_time_only(cell)
        if parsed is not None:
            return parsed
    return None


def _speed_columns(layout: dict[str, Any]) -> list[tuple[int, str, str, float | None]]:
    if layout.get("ranged"):
        return list(layout["columns"])
    return [
        (col, direction, bin_name, _speed_mph_for_bin(bin_name))
        for col, direction, bin_name in layout["columns"]
    ]


def _extract_speed_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    matrix = _sheet_matrix(sheet)
    layout = _find_speed_layout(matrix) or _find_range_speed_layout(matrix)
    if not layout:
        return []

    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    ranged = bool(layout.get("ranged"))
    columns = _speed_columns(layout)
    start = (layout["start_idx"] if ranged else layout["bound_upper_idx"]) + 1
    # Two-row bound sheets only store the labeled 15-minute block.
    # Old range-column sheets have no such label; store interval rows until totals.
    gated = not ranged
    observations: list[Observation] = []
    in_fifteen = not gated

    for row in matrix[start:]:
        label = _leading_label(row) if ranged else _norm(row[0] if row else "")
        label_u = label.upper()
        if _FIFTEEN_LABEL.search(label):
            in_fifteen = True
            continue
        if _HOURLY_LABEL.search(label):
            in_fifteen = False
            continue
        if _STOP_SPEED_ROW.match(label_u) or (ranged and _CLASS_STOP_ROW.match(label)):
            if ranged and not gated:
                break
            in_fifteen = False
            continue
        if not in_fifteen:
            continue

        t = _row_time(row)
        if t is None:
            continue
        ts = datetime.combine(study_date, t)
        for col_idx, direction, bin_name, speed_mph in columns:
            raw = row[col_idx] if col_idx < len(row) else None
            value = _dec(raw)
            if not is_present_obs_value(value):
                continue
            dimensions: dict[str, Any] = {"speed_bin": bin_name}
            if speed_mph is not None:
                dimensions["speed_mph"] = speed_mph
            # Bin labels are mph ranges, not a vehicle class.
            # The newer bound template still stores Auto. The old Special Speed
            # range template never names a class, so it must not become BT-AUTO.
            vehicle_class = "Auto"
            if ranged:
                vehicle_class = None
                dimensions["omit_vehicle_type"] = True
            obs = Observation(
                obs_timestamp=ts,
                metric="Speed Bin Count",
                value=value,
                direction=direction,
                movement=direction,
                vehicle_class=vehicle_class,
                lane=bin_name,
                dimensions=dimensions,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations


def _find_class_layout(matrix: list[list[Any]]) -> dict[str, Any] | None:
    """Direction headers + FHWA #1..#13 class columns (NDS CLASSIFICATION template).

    Direction may be ``NORTHBOUND`` or ``North Bound``. Class columns are ``#1``
    or ``# 1`` on the following row. ``# 1`` is FHWA1.
    """
    for idx, row in enumerate(matrix[:40]):
        cells = [_header_token(c) for c in row]
        dir_hits = [c for c in cells if _approach_header(c)]
        if len(dir_hits) < 1:
            continue
        class_idx = idx + 1
        if class_idx >= len(matrix):
            continue
        class_row = matrix[class_idx]
        columns: list[tuple[int, str, str, int]] = []
        active_dir: str | None = None
        width = max(len(row), len(class_row))
        for col in range(width):
            label = _header_token(row[col] if col < len(row) else None)
            approach = _approach_header(label)
            if approach:
                active_dir = approach
            elif label in {"TOTAL", "TOTALS"} or is_aggregate_movement_label(label):
                active_dir = None
                continue
            elif label in {"TIME"}:
                continue
            if not active_dir:
                continue
            match = _HASH_CLASS_RE.match(_norm(class_row[col] if col < len(class_row) else None))
            if not match:
                continue
            number = int(match.group(1))
            if not 1 <= number <= 15:
                continue
            columns.append((col, active_dir, f"FHWA{number}", number))
        if len(columns) >= 3:
            return {"header_idx": idx, "class_row_idx": class_idx, "columns": columns}
    return None


def _extract_class_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    matrix = _sheet_matrix(sheet)
    layout = _find_class_layout(matrix)
    if not layout:
        return []

    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    columns: list[tuple[int, str, str, int]] = layout["columns"]
    observations: list[Observation] = []
    # Sheets that label a 15-MINUTE BREAKDOWN keep that gate so the hourly
    # block above it is skipped. Specials workbooks put 15-min data on its own
    # sheet with no such label; those rows are the raw intervals.
    gated = any(
        _FIFTEEN_LABEL.search(_norm(cell))
        for row in matrix
        for cell in row[:3]
        if _norm(cell)
    )
    in_fifteen = not gated

    for row in matrix[layout["class_row_idx"] + 1 :]:
        label = _leading_label(row)
        if gated:
            if _FIFTEEN_LABEL.search(label):
                in_fifteen = True
            if _HOURLY_LABEL.search(label):
                in_fifteen = False
                continue
            if _CLASS_STOP_ROW.match(label):
                in_fifteen = False
                continue
            if not in_fifteen:
                continue
        elif _CLASS_STOP_ROW.match(label):
            break

        t = _row_time(row)
        if t is None:
            continue
        ts = datetime.combine(study_date, t)
        for col_idx, direction, class_name, fhwa_number in columns:
            raw = row[col_idx] if col_idx < len(row) else None
            value = _dec(raw)
            if not is_present_obs_value(value):
                continue
            obs = Observation(
                obs_timestamp=ts,
                metric="Volume Count",
                value=value,
                direction=direction,
                movement=direction,
                vehicle_class=class_name,
                fhwa_class_number=fhwa_number,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations


_AM_PM_STOP_ROW = re.compile(
    r"^(TOTALS?|SPLIT|DAILY|HOURLY|PEAK|MAX|ROW|PHF|COMBINED|VOLUME STATS)\b",
    re.I,
)


def _is_am_pm_volume_header(row: list[Any]) -> bool:
    cells = [_header_token(c) for c in row]
    if "AM PERIOD" not in cells and "PM PERIOD" not in cells:
        return False
    return sum(1 for c in cells if c in _VOLUME_DIRS) >= 2


def _find_am_pm_volume_layout(
    matrix: list[list[Any]],
) -> tuple[int, list[tuple[int, list[tuple[int, str]]]]] | None:
    """Return (header_idx, [(time_col, [(data_col, direction), ...]), ...])."""
    for idx, row in enumerate(matrix):
        if not _is_am_pm_volume_header(row):
            continue
        cells = [_header_token(c) for c in row]
        period_cols = [(col_idx, token) for col_idx, token in enumerate(cells) if token in {"AM PERIOD", "PM PERIOD"}]
        blocks: list[tuple[int, list[tuple[int, str]]]] = []
        for period_idx, (period_col, _period_name) in enumerate(period_cols):
            next_period_col = period_cols[period_idx + 1][0] if period_idx + 1 < len(period_cols) else len(cells)
            dirs: list[tuple[int, str]] = []
            for col_idx in range(period_col + 1, next_period_col):
                token = cells[col_idx]
                if token in _VOLUME_DIRS:
                    dirs.append((col_idx, token))
                elif token in {"TOTAL", "TOTALS"}:
                    break
            if dirs:
                blocks.append((period_col, dirs))
        if blocks:
            return idx, blocks
    return None


def _am_pm_volume_stop_row(row: list[Any], time_col: int) -> bool:
    cell = row[time_col] if time_col < len(row) else None
    text = _norm_upper(cell)
    if not text:
        return False
    return bool(_AM_PM_STOP_ROW.match(text))


def _extract_volume_am_pm_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    matrix = _sheet_matrix(sheet)
    found = _find_am_pm_volume_layout(matrix)
    if not found:
        return []

    header_idx, blocks = found
    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    observations: list[Observation] = []
    primary_time_col = blocks[0][0]
    for row in matrix[header_idx + 1 :]:
        if _am_pm_volume_stop_row(row, primary_time_col):
            break

        for time_col, dir_cols in blocks:
            if _am_pm_volume_stop_row(row, time_col):
                continue
            t = _parse_time_only(row[time_col] if time_col < len(row) else None)
            if t is None:
                continue
            ts = datetime.combine(study_date, t)
            for col_idx, direction in dir_cols:
                value = _dec(row[col_idx] if col_idx < len(row) else None)
                if not is_present_obs_value(value):
                    continue
                obs = Observation(
                    obs_timestamp=ts,
                    metric="Volume Count",
                    value=value,
                    direction=direction,
                    movement=direction,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
                sync_obs_movement(obs)
                observations.append(obs)
    return observations


def _volume_sheet_is_am_pm_period(sheet: TableSheet) -> bool:
    if _sheet_kind(sheet) != "volume":
        return False
    return _find_am_pm_volume_layout(_sheet_matrix(sheet)) is not None


def _find_volume_header(matrix: list[list[Any]]) -> tuple[int, list[tuple[int, str]]] | None:
    for idx, row in enumerate(matrix):
        cells = [_header_token(c) for c in row]
        if "TIME" not in cells:
            continue
        mapped: list[tuple[int, str]] = []
        i = 0
        while i < len(cells):
            if cells[i] != "TIME":
                i += 1
                continue
            # 15-min groups put NB/SB/EB/WB immediately after TIME.
            # Hourly groups insert a blank / end-time column before directions.
            next_cell = cells[i + 1] if i + 1 < len(cells) else ""
            if next_cell not in _VOLUME_DIRS:
                i += 1
                continue
            for j in range(i + 1, min(i + 6, len(cells))):
                token = cells[j]
                if token in _VOLUME_DIRS:
                    mapped.append((j, token))
                elif token in {"TOTAL", "TOTALS"}:
                    break
                elif token:
                    break
            i += 1
        if mapped:
            return idx, mapped
    return None


def _volume_section_is_fifteen(matrix: list[list[Any]], header_idx: int) -> bool:
    for row in matrix[max(0, header_idx - 5) : header_idx + 1]:
        text = " ".join(_norm(c) for c in row if _norm(c))
        if _FIFTEEN_LABEL.search(text):
            return True
        if _HOURLY_LABEL.search(text) and "15" not in text.upper():
            return False
    return True


def _extract_volume_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    am_pm_obs = _extract_volume_am_pm_sheet(
        sheet,
        meta=meta,
        source_file=source_file,
        project_hint=project_hint,
    )
    if am_pm_obs:
        return am_pm_obs

    matrix = _sheet_matrix(sheet)
    found = _find_volume_header(matrix)
    if not found:
        return []
    header_idx, columns = found
    if not _volume_section_is_fifteen(matrix, header_idx):
        return []

    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    observations: list[Observation] = []
    for row in matrix[header_idx + 1 :]:
        first = _norm_upper(row[0] if row else "")
        if not first:
            # still may have PM block times in later columns
            pass
        if first.startswith("DAILY") or _HOURLY_LABEL.search(first) or first.startswith("AM PERIOD"):
            break
        if _STOP_SPEED_ROW.match(first):
            break

        # Collect distinct time slots present in 15-min TIME columns only.
        # Columns list already excludes TOTAL / hourly dirs.
        # Each TIME group starts at TIME and dirs follow; we evaluate each mapped col
        # against the nearest preceding TIME cell in the same group.
        time_by_group: dict[int, time | None] = {}
        current_time: time | None = None
        group_id = -1
        header_cells = [_header_token(c) for c in matrix[header_idx]]
        for col_idx, cell in enumerate(row):
            if col_idx < len(header_cells) and header_cells[col_idx] == "TIME":
                group_id += 1
                current_time = _parse_time_only(cell)
                time_by_group[group_id] = current_time

        # Rebuild group membership for mapped direction columns.
        group_of_col: dict[int, int] = {}
        group_id = -1
        for col_idx, label in enumerate(header_cells):
            if label == "TIME":
                group_id += 1
            elif label in _VOLUME_DIRS and group_id >= 0:
                group_of_col[col_idx] = group_id

        for col_idx, direction in columns:
            gid = group_of_col.get(col_idx)
            if gid is None:
                continue
            t = time_by_group.get(gid)
            if t is None:
                continue
            # Hourly block times are often strings like "00:00" with a second bound column;
            # 15-min values are true time cells. If this TIME cell looks like an hour label
            # pair (no minutes other than :00 only AND neighboring header isn't NB...), skip.
            value = _dec(row[col_idx] if col_idx < len(row) else None)
            if not is_present_obs_value(value):
                continue
            ts = datetime.combine(study_date, t)
            obs = Observation(
                obs_timestamp=ts,
                metric="Volume Count",
                value=value,
                direction=direction,
                movement=direction,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations


def _volume_sheet_is_nds_fifteen(sheet: TableSheet) -> bool:
    """True when a VOLUME sheet has raw 15-minute NB/SB/EB/WB counts."""
    if _volume_sheet_is_am_pm_period(sheet):
        return True
    matrix = _sheet_matrix(sheet)
    if not any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row if _norm(c)):
        return False
    found = _find_volume_header(matrix)
    if not found:
        return False
    return _volume_section_is_fifteen(matrix, found[0])


def _class_sheet_is_nds_fifteen(sheet: TableSheet) -> bool:
    """True when a CLASSIFICATION sheet has FHWA bins at 15-minute grain."""
    matrix = _sheet_matrix(sheet)
    if not _find_class_layout(matrix):
        return False
    if any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c)):
        return True
    name = _norm_upper(sheet.name)
    return "15" in name and "HOUR" not in name


def _class_sheet_role(sheet: TableSheet) -> str:
    """``summary``, ``hourly``, or ``fifteen`` for a classification worksheet."""
    name = _norm_upper(sheet.name)
    if "SUMMARY" in name:
        return "summary"
    if name.startswith("HOURLY") or name.startswith("HOUR "):
        return "hourly"
    if _class_sheet_is_nds_fifteen(sheet):
        return "fifteen"
    matrix = _sheet_matrix(sheet)
    has_hourly = any(_HOURLY_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c))
    has_fifteen = any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c))
    if has_hourly and not has_fifteen:
        return "hourly"
    return "fifteen"


def _speed_sheet_role(sheet: TableSheet) -> str:
    """``summary``, ``hourly``, or ``fifteen`` for a speed worksheet."""
    name = _norm_upper(sheet.name)
    if "SUMMARY" in name:
        return "summary"
    if name.startswith("HOURLY") or name.startswith("HOUR "):
        return "hourly"
    matrix = _sheet_matrix(sheet)
    has_bins = bool(_find_speed_layout(matrix) or _find_range_speed_layout(matrix))
    if not has_bins:
        return "other"
    if "15" in name and "HOUR" not in name:
        return "fifteen"
    has_hourly = any(_HOURLY_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c))
    has_fifteen = any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c))
    if has_hourly and not has_fifteen:
        return "hourly"
    return "fifteen"


def is_mph_sheet_name(name: str | None) -> bool:
    """True for worksheets named MPH / MPH* (NDS raw vehicle Input Data tab)."""
    text = _norm_upper(name)
    return text == "MPH" or text.startswith("MPH")


def iter_mph_sheets(workbook: RawWorkbook) -> list[TableSheet]:
    return [sheet for sheet in workbook.sheets if _sheet_kind(sheet) == "mph"]


def workbook_has_mph_input(workbook: RawWorkbook) -> bool:
    """True when a sheet named MPH (or MPH*) has the Input Data Lane/Speed table."""
    for sheet in iter_mph_sheets(workbook):
        if _find_mph_input_layout(_sheet_matrix(sheet)):
            return True
    return False


def mph_only_workbook(workbook: RawWorkbook) -> RawWorkbook:
    """Return a workbook view limited to MPH sheets (for MPH-primary ingest)."""
    mph_sheets = iter_mph_sheets(workbook)
    if not mph_sheets or len(mph_sheets) == len(workbook.sheets):
        return workbook
    return RawWorkbook(
        sheets=list(mph_sheets),
        source_kind=workbook.source_kind,
        filename=workbook.filename,
        payload=workbook.payload,
        encoding_note=workbook.encoding_note,
    )


def _infer_deliverable_type(kinds: set[str]) -> str:
    """ATR Speed when SPD/MPH present; otherwise ATR Volume (CLS/VOL class reports)."""
    return "ATR Speed" if ("speed" in kinds or "mph" in kinds) else "ATR Volume"


class NdsAdtSpeedAdapter:
    """NDS ADT Speed/Class/Volume template.

    Prefer MPH Input Data (per-vehicle mph only) when present.
    Derived SPD/CLS/VOL sheets and MPH 15-min volume rollups are never plotted
    alongside MPH. Otherwise keep 15-min SPD/CLS bins + 15-min VOL. Hourly /
    daily / statistics blocks are skipped so only the lowest available
    granularity is kept.
    """

    id = "nds_adt_speed"
    deliverable_type = "ATR Speed"
    priority = 96
    min_confidence = 0.55

    def infer_deliverable_type(self, workbook: RawWorkbook) -> str:
        kinds = {_sheet_kind(sheet) for sheet in workbook.sheets}
        return _infer_deliverable_type(kinds)

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"excel", "xls"}:
            return 0.0
        # Average Daily Volume/Class/Speed summaries are handled by nds_average_daily.
        try:
            from app.ingest.extractors.adapters.nds_average_daily import (
                workbook_is_average_daily_report,
            )

            if workbook_is_average_daily_report(workbook):
                return 0.0
        except Exception:
            pass
        kinds = {_sheet_kind(sheet) for sheet in workbook.sheets}
        has_mph_input = any(
            _sheet_kind(sheet) == "mph" and _find_mph_input_layout(_sheet_matrix(sheet))
            for sheet in workbook.sheets
        )
        if has_mph_input and ("speed" in kinds or "volume" in kinds):
            return 0.97
        if has_mph_input:
            return 0.96
        if "speed" in kinds and "volume" in kinds:
            if any(
                _sheet_kind(sheet) == "speed" and _speed_sheet_role(sheet) == "fifteen"
                for sheet in workbook.sheets
            ):
                return 1.0
            return 0.95
        if "class" in kinds and "volume" in kinds:
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) == "class" and _class_sheet_role(sheet) == "fifteen":
                    return 1.0
        if "speed" in kinds:
            saw_layout = False
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) != "speed":
                    continue
                if _speed_sheet_role(sheet) == "fifteen":
                    return 1.0
                matrix = _sheet_matrix(sheet)
                if _find_speed_layout(matrix) or _find_range_speed_layout(matrix):
                    saw_layout = True
            if saw_layout:
                return 0.9
        if "class" in kinds:
            saw_layout = False
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) != "class":
                    continue
                if _class_sheet_role(sheet) == "fifteen":
                    return 1.0
                if _find_class_layout(_sheet_matrix(sheet)):
                    saw_layout = True
            if saw_layout:
                return 0.9
        if "volume" in kinds:
            # Standalone VOL report: prefer 15-min over side-by-side hourly block
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) == "volume" and _volume_sheet_is_nds_fifteen(sheet):
                    return 0.92
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        kinds = {_sheet_kind(sheet) for sheet in workbook.sheets}
        deliverable = _infer_deliverable_type(kinds)
        meta = StudyMetadata(
            deliverable_type=deliverable,
            source_file=source_file,
            project_id=parse_project_code(project_hint),
            interval_min=15,
        )
        observations: list[Observation] = []
        sheets_used: list[str] = []
        warnings: list[str] = []
        has_mph_input = workbook_has_mph_input(workbook)

        mph_obs: list[Observation] = []
        for sheet in workbook.sheets:
            if _sheet_kind(sheet) != "mph":
                continue
            mph_obs = _extract_mph_sheet(
                sheet, meta=meta, source_file=source_file, project_hint=project_hint
            )
            if mph_obs:
                observations.extend(mph_obs)
                sheets_used.append(sheet.name)
                _harvest_metadata_from_sheets(
                    workbook.sheets,
                    meta=meta,
                    source_file=source_file,
                    project_hint=project_hint,
                )
                warnings.append(
                    f"Sheet '{sheet.name}': using Input Data (A-I) for per-vehicle speed; "
                    "SPD/VOL/CLS and derived volume rollups skipped"
                )
                break

        if mph_obs:
            # MPH is the raw source — never plot derived SPD/VOL/CLS aggregates.
            pass
        elif has_mph_input:
            raise ValueError(
                f"{self.id}: MPH Input Data present but produced no observations in {source_file}; "
                "refusing to plot derived SPD/VOL/CLS sheets"
            )
        else:
            # No usable MPH Input Data → CLS/SPD/VOL at 15-minute granularity only.
            has_fifteen_class = any(
                _sheet_kind(sheet) == "class" and _class_sheet_role(sheet) == "fifteen"
                for sheet in workbook.sheets
            )
            has_fifteen_speed = any(
                _sheet_kind(sheet) == "speed" and _speed_sheet_role(sheet) == "fifteen"
                for sheet in workbook.sheets
            )
            for sheet in workbook.sheets:
                kind = _sheet_kind(sheet)
                if kind == "mph":
                    warnings.append(f"Sheet '{sheet.name}': skipped (no Input Data Lane/Speed table)")
                    continue
                if kind == "speed":
                    role = _speed_sheet_role(sheet)
                    # Summary is NB+SB combined. Hourly repeats the 15-min bins.
                    if role == "summary" or (role == "hourly" and has_fifteen_speed):
                        continue
                    sheet_obs = _extract_speed_sheet(
                        sheet, meta=meta, source_file=source_file, project_hint=project_hint
                    )
                elif kind == "class":
                    role = _class_sheet_role(sheet)
                    # Summary is NB+SB combined. Hourly repeats the 15-min bins.
                    if role == "summary" or (role == "hourly" and has_fifteen_class):
                        continue
                    sheet_obs = _extract_class_sheet(
                        sheet, meta=meta, source_file=source_file, project_hint=project_hint
                    )
                elif kind == "volume":
                    sheet_obs = _extract_volume_sheet(
                        sheet, meta=meta, source_file=source_file, project_hint=project_hint
                    )
                else:
                    continue
                if sheet_obs:
                    observations.extend(sheet_obs)
                    sheets_used.append(sheet.name)

        if not observations:
            raise ValueError(f"{self.id}: no SPD/CLS/VOL/MPH observations in {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        # When MPH is primary, only list the raw sheet as plotted; keep full tab list for UI.
        all_sheet_names = [s.name for s in workbook.sheets]
        meta.extras["workbook_sheets"] = sheets_used if mph_obs else all_sheet_names
        meta.extras["workbook_sheet_names"] = all_sheet_names
        meta.extras["granularity"] = "15-minute"
        meta.extras["source_mode"] = "mph_input" if mph_obs else "summary_15min"
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
            warnings=warnings,
        )
