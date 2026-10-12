"""BT manual-count CSV / Locations List parsing (pure — no database writes)."""
from __future__ import annotations

import csv
import io
import json
import re
from datetime import date, datetime
from pathlib import Path
from typing import Any

from app.models.upload.records import UploadJobTrans
from app.bt.bt_records import bt_row_to_upload, upload_to_bt_row
from app.text_chars import (
    collapse_non_alnum_to_dash,
    count_cell_has_special_characters,
    is_ascii_count_text,
    is_ascii_movement_or_direction,
    norm_ascii_header,
)

# ── job_trans_store.py ────────────────────────────────────────────────────────

_JOB_TRANS_COLUMN_PAYLOAD_KEYS = {
    "loc_id",
    "zone_id",
    "proj_id",
    "source_type",
    "zone_index",
    "trajectory_index",
    "sequence_index",
    "start_frame",
    "end_frame",
    "entry_name",
    "exit_name",
    "types",
    "speed",
    "lane",
    "lane_idx",
    "track_points_count",
    "wheel_records_count",
    "confidence_values",
    "confs",
    "interval_start",
    "movement",
    "count_value",
}

_DIM_PAYLOAD_RESERVED = {
    "source",
    "capture_date",
    "file_name",
    "parsing_method",
    "parse_date",
    "proj_id",
    "trans_id",
    "parent_trans_id",
    "trans_type",
}

# ── csv_ingest.py ─────────────────────────────────────────────────────────────

CSV_HEADER_KEYS = {
    "unit type:": "unit_type",
    "serial number:": "serial_number",
    "id:": "device_id",
    "location:": "location_code",
    "comments:": "comments",
    "measurements:": "measurements",
    "start date:": "start_date",
    "start time:": "start_time",
    "title:": "title",
}

from app.bt.bt_movement_columns import (
    BIKE_MOVEMENT_COLUMNS,
    PEDS_MOVEMENT_COLUMNS,
    is_peds_movement,
    is_plottable_manual_count_column,
    is_tmc_movement,
    parse_manual_count_movement,
)


def clean_payload(payload: dict | None, duplicate_keys: set[str]) -> dict | None:
    if not isinstance(payload, dict):
        return payload
    cleaned = {key: value for key, value in payload.items() if key not in duplicate_keys}
    return cleaned or None


def clean_dim_payload(payload: dict | None) -> dict | None:
    return clean_payload(payload, _DIM_PAYLOAD_RESERVED)


def clean_job_payload(payload: dict | None) -> dict | None:
    return clean_payload(payload, _JOB_TRANS_COLUMN_PAYLOAD_KEYS)


def type_values(row: dict) -> list[str]:
    return [str(value or "").strip().upper() for value in (row.get("types") or [])]


def is_bikes_row(row: dict) -> bool:
    from app.services.job_trans_store import _is_bikes_row

    return _is_bikes_row(row)


def bike_entry_exit_from_movement(movement: str | None) -> dict[str, str] | None:
    from app.services.job_trans_store import _bike_entry_exit_from_movement

    return _bike_entry_exit_from_movement(movement)


def prepare_csv_row_for_insert(
    row: dict,
    *,
    resolved_types: list[str] | None = None,
    object_name: str = "",
) -> dict:
    """Final row shape before tbl_job_trans insert (types + TMC entry/exit mapping)."""
    from app.services.job_trans_store import apply_csv_entry_exit_for_row

    out = dict(row)
    if resolved_types is not None:
        out["types"] = resolved_types
    entry_name, exit_name, movement = apply_csv_entry_exit_for_row(out, object_name=object_name)
    out["movement"] = movement
    out["entry_name"] = entry_name
    out["exit_name"] = exit_name
    out["payload"] = clean_job_payload(out.get("payload"))
    return out


# ── Manual-count CSV parse (used by plot_csv_file_mappings / ingestify plot) ──


def build_dim_csv_payload(
    *,
    header_meta: dict,
    interval_count: int,
    object_name: str,
    project_code: str | None,
    interval_minutes: int | None = None,
) -> dict:
    """JSON payload stored on dim_job_trans for one uploaded CSV file."""
    merged = clean_dim_payload(
        {
            "header": header_meta,
            "interval_count": interval_count,
        }
    ) or {}
    merged["status"] = "downloaded"
    merged["object_name"] = object_name
    if interval_minutes is not None:
        merged["interval_minutes"] = interval_minutes
    if project_code:
        merged["project_code"] = project_code
        merged["project_name"] = project_code
    return merged


SUPPORTED_INTERVAL_MINUTES = (1, 5, 15)
DEFAULT_INTERVAL_MINUTES = 15

# Preferred / common BT counter export style (US month/day).
# Slashes, dashes, and optional seconds/AM/PM are all normal Microtally exports.
_STANDARD_TIME_PARSE_FORMATS = (
    "%m/%d/%Y %H:%M",
    "%m/%d/%Y %I:%M %p",
    "%m/%d/%Y %H:%M:%S",
    "%m/%d/%Y %I:%M:%S %p",
    "%m-%d-%Y %H:%M",
    "%m-%d-%Y %I:%M %p",
    "%m-%d-%Y %H:%M:%S",
    "%m-%d-%Y %I:%M:%S %p",
    "%m/%d/%y %H:%M",
    "%m/%d/%y %I:%M %p",
    "%m/%d/%y %H:%M:%S",
    "%m/%d/%y %I:%M:%S %p",
    "%m-%d-%y %H:%M",
    "%m-%d-%y %I:%M %p",
    "%m-%d-%y %H:%M:%S",
    "%m-%d-%y %I:%M:%S %p",
)

# Still plottable, but flagged in DB Check as a non-standard TIME format.
_EXTENDED_TIME_PARSE_FORMATS = (
    "%d/%m/%Y %H:%M",
    "%d/%m/%Y %I:%M %p",
    "%d/%m/%Y %H:%M:%S",
    "%d/%m/%Y %I:%M:%S %p",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%d/%m/%y %H:%M",
    "%d/%m/%y %I:%M %p",
    "%d/%m/%y %H:%M:%S",
    "%d/%m/%y %I:%M:%S %p",
    "%d-%m-%Y %H:%M",
    "%d-%m-%Y %I:%M %p",
)

_TIME_PARSE_FORMATS = _STANDARD_TIME_PARSE_FORMATS + _EXTENDED_TIME_PARSE_FORMATS

_GLUED_AMPM_RE = re.compile(r"(?i)(?<=\d)(a\.?m\.?|p\.?m\.?)$")
_AM_TOKEN_RE = re.compile(r"(?i)\ba\.?m\.?\s*$")
_PM_TOKEN_RE = re.compile(r"(?i)\bp\.?m\.?\s*$")
_FRAC_SECONDS_RE = re.compile(r":(\d{2})\.\d+")
_ISO_T_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})T")


def _normalize_time_cell(value: str) -> str:
    """Collapse Excel/CSV TIME quirks so valid dates are not reported as invalid.

    Handles extra/nbsp spaces, glued AM/PM (`5:45:00PM`), `a.m.` tokens,
    ISO `T` separators, and fractional seconds.
    """
    text = (value or "").replace("\ufeff", "").replace("\u200b", "")
    text = " ".join("".join(" " if ch.isspace() else ch for ch in text).split())
    if not text:
        return ""
    text = _ISO_T_RE.sub(r"\1 ", text, count=1)
    text = _FRAC_SECONDS_RE.sub(r":\1", text)
    text = _GLUED_AMPM_RE.sub(r" \1", text)
    text = _AM_TOKEN_RE.sub("AM", text)
    text = _PM_TOKEN_RE.sub("PM", text)
    return text.strip()


def _try_parse_datetime(value: str, formats: tuple[str, ...]) -> datetime | None:
    for fmt in formats:
        try:
            return datetime.strptime(value, fmt).replace(second=0, microsecond=0)
        except ValueError:
            continue
    return None


def parse_raw_datetime(value: str) -> datetime | None:
    """Parse a CSV TIME cell to exact minute precision (no interval flooring)."""
    value = _normalize_time_cell(value)
    if not value:
        return None
    return _try_parse_datetime(value, _TIME_PARSE_FORMATS)


def parse_raw_datetime_with_kind(value: str) -> tuple[datetime | None, str | None]:
    """Return (datetime, 'standard'|'extended'|None) for TIME format classification."""
    value = _normalize_time_cell(value)
    if not value:
        return None, None
    standard = _try_parse_datetime(value, _STANDARD_TIME_PARSE_FORMATS)
    if standard is not None:
        return standard, "standard"
    extended = _try_parse_datetime(value, _EXTENDED_TIME_PARSE_FORMATS)
    if extended is not None:
        return extended, "extended"
    return None, None


def is_nonstandard_time_format(value: str) -> bool:
    """True when TIME parses only via extended formats (day-first or ISO)."""
    _dt, kind = parse_raw_datetime_with_kind(value)
    return kind == "extended"


def normalize_interval_datetime(dt: datetime) -> datetime:
    ts = dt.replace(second=0, microsecond=0)
    if ts.tzinfo is not None:
        ts = ts.replace(tzinfo=None)
    return ts


def floor_to_interval_minutes(dt: datetime, interval_minutes: int) -> datetime:
    step = max(1, int(interval_minutes))
    if step == 1:
        return normalize_interval_datetime(dt)
    minute = (dt.minute // step) * step
    return dt.replace(minute=minute, second=0, microsecond=0)


def floor_to_15_min(dt: datetime) -> datetime:
    return floor_to_interval_minutes(dt, 15)


def snap_interval_minutes(inferred: int) -> int:
    if inferred <= 0:
        return DEFAULT_INTERVAL_MINUTES
    return min(SUPPORTED_INTERVAL_MINUTES, key=lambda x: abs(x - inferred))


def infer_interval_minutes(times: list[datetime | None]) -> int:
    """Infer the dominant interval in minutes from consecutive timestamps."""
    deltas: list[int] = []
    prev: datetime | None = None
    for current in times:
        if current is None:
            continue
        if prev is not None:
            mins = int((current - prev).total_seconds() // 60)
            if mins > 0:
                deltas.append(mins)
        prev = current
    if not deltas:
        return DEFAULT_INTERVAL_MINUTES
    freq: dict[int, int] = {}
    for delta in deltas:
        freq[delta] = freq.get(delta, 0) + 1
    inferred = sorted(freq.items(), key=lambda x: (-x[1], x[0]))[0][0]
    return snap_interval_minutes(inferred)


def collect_csv_time_values(file_bytes: bytes) -> list[datetime]:
    values: list[datetime] = []
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    for raw_row in reader:
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue
        time_val = (raw_row[0] if raw_row else "").strip()
        if not time_val:
            continue
        parsed = parse_raw_datetime(time_val)
        if parsed is not None:
            values.append(parsed)
    return values


def infer_interval_minutes_from_csv_bytes(file_bytes: bytes) -> int:
    return infer_interval_minutes(collect_csv_time_values(file_bytes))


def parse_interval_start(value: str) -> datetime | None:
    """Parse CSV TIME to the exact timestamp stored on tbl_job_trans.interval_start."""
    return parse_raw_datetime(value)


def find_duplicate_time_rows(file_bytes: bytes) -> list[dict[str, Any]]:
    """Spreadsheet rows that share the same parsed TIME value (duplicate timestamps)."""
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    line_no = 0
    by_interval: dict[datetime, list[tuple[int, str]]] = {}

    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        time_val = (raw_row[0] if raw_row else "").strip()
        if not time_val:
            continue
        interval_start = parse_raw_datetime(time_val)
        if interval_start is None:
            continue
        norm = normalize_interval_datetime(interval_start)
        by_interval.setdefault(norm, []).append((line_no, time_val))

    issues: list[dict[str, Any]] = []
    for interval_start in sorted(by_interval.keys()):
        entries = by_interval[interval_start]
        if len(entries) <= 1:
            continue
        lines = [line for line, _ in entries]
        time_label = entries[0][1]
        repeats = ", ".join(str(line) for line in lines[1:])
        issues.append(
            {
                "time": time_label,
                "line": lines[0],
                "lines": lines,
                "detail": (
                    f"Duplicate TIME ({len(entries)} rows; lines {', '.join(map(str, lines))}); "
                    f"line {repeats} not plotted"
                ),
            }
        )
    return issues


def find_out_of_order_time_rows(file_bytes: bytes) -> list[dict[str, Any]]:
    """TIME rows whose parsed timestamp is earlier than a prior TIME row in file order."""
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    line_no = 0
    issues: list[dict[str, Any]] = []
    prev_interval: datetime | None = None
    prev_time_label: str | None = None

    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        time_val = (raw_row[0] if raw_row else "").strip()
        if not time_val:
            continue
        interval_start = parse_raw_datetime(time_val)
        if interval_start is None:
            continue
        norm = normalize_interval_datetime(interval_start)
        if prev_interval is not None and norm < prev_interval:
            issues.append(
                {
                    "time": time_val,
                    "line": line_no,
                    "column": "TIME",
                    "detail": (
                        f"Out of chronological order (follows {prev_time_label}; "
                        "plotted to database)"
                    ),
                }
            )
        prev_interval = norm
        prev_time_label = time_val

    return issues


def find_nonstandard_time_format_rows(file_bytes: bytes) -> list[dict[str, Any]]:
    """TIME rows that parse only with extended formats (still plotted)."""
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    line_no = 0
    issues: list[dict[str, Any]] = []

    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        time_val = (raw_row[0] if raw_row else "").strip()
        if not time_val:
            continue
        if not is_nonstandard_time_format(time_val):
            continue
        issues.append(
            {
                "time": time_val,
                "line": line_no,
                "column": "TIME",
                "detail": (
                    "Non-standard TIME format (day-first date); "
                    "plotted to database"
                ),
            }
        )
    return issues


def find_unparseable_time_rows(file_bytes: bytes) -> list[dict[str, Any]]:
    """Spreadsheet rows after the TIME header whose TIME cell does not parse.

    Also flags blank TIME when the row still has count data (required TIME missing).
    Completely empty trailing rows are ignored.
    """
    issues: list[dict[str, Any]] = []
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    line_no = 0

    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        time_val = (raw_row[0] if raw_row else "").strip()
        has_count_data = any(cell_has_meaningful_count(cell) for cell in raw_row[1:])
        if not time_val:
            if has_count_data:
                issues.append(
                    {
                        "line": line_no,
                        "time": "",
                        "column": "TIME",
                        "detail": (
                            f"Row {line_no}, col A: Missing required TIME value "
                            "(row not plotted)"
                        ),
                    }
                )
            continue
        if parse_raw_datetime(time_val) is None:
            issues.append(
                {
                    "line": line_no,
                    "time": time_val,
                    "column": "TIME",
                    "detail": (
                        f'Row {line_no}, col A: Invalid TIME / date format "{time_val}" '
                        "(row not plotted)"
                    ),
                }
            )

    return issues


_DECIMAL_COUNT_RE = re.compile(r"^-?\d+\.\d+$")


def cell_has_meaningful_count(raw: Any) -> bool:
    """True when a count cell has a non-empty, non-zero value (not Excel padding)."""
    text = str(raw or "").strip()
    if not text:
        return False
    try:
        return float(text) != 0
    except ValueError:
        return True


def csv_bytes_have_meaningful_cell_content(file_bytes: bytes) -> bool:
    """True when at least one CSV cell has non-whitespace text.

    Comma-, tab-, or semicolon-only rows (no headers or data) are treated as empty.
    """
    if not file_bytes.strip():
        return False
    try:
        text_data = file_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return True
    reader = csv.reader(io.StringIO(text_data))
    for raw_row in reader:
        for cell in raw_row:
            if (cell or "").strip():
                return True
    return False


def excel_column_label(index_1based: int) -> str:
    """1-based spreadsheet column number → A, B, …, AG."""
    n = int(index_1based)
    if n < 1:
        return str(index_1based)
    letters: list[str] = []
    while n:
        n, rem = divmod(n - 1, 26)
        letters.append(chr(65 + rem))
    return "".join(reversed(letters))


def count_cell_text(raw: Any) -> str:
    if raw is None:
        return ""
    if isinstance(raw, bool):
        return str(raw)
    if isinstance(raw, int):
        return str(raw)
    if isinstance(raw, float):
        return str(raw)
    return str(raw).strip()


def classify_count_cell(raw: Any) -> str:
    """Classify a CSV count cell: empty | integer | decimal | negative | invalid."""
    text = count_cell_text(raw)
    if not text:
        return "empty"
    if not is_ascii_count_text(text):
        return "invalid"

    try:
        val = float(text)
    except ValueError:
        return "invalid"

    if val != int(val):
        return "decimal"
    if _DECIMAL_COUNT_RE.fullmatch(text):
        return "decimal"
    if val < 0:
        return "negative"
    return "integer"


def parse_plottable_int(value: str) -> int | None:
    """Return a whole-number count for DB insert (negative allowed), or None if not plottable."""
    if classify_count_cell(value) not in ("integer", "negative"):
        return None
    return int(float(count_cell_text(value)))


def parse_int(value: str) -> int:
    """Legacy coerce-to-int; prefer parse_plottable_int for new plot paths."""
    try:
        return int(float((value or "0").strip() or "0"))
    except ValueError:
        return 0


def movement_entry_exit(movement: str) -> tuple[str | None, str | None]:
    """Initial parse from CSV column header; replaced later by job_trans_store for TMC compass."""
    parsed = parse_manual_count_movement(movement)
    if not parsed:
        return None, None
    return parsed.get("entry_name"), parsed.get("exit_name")


def infer_vehicle_types(
    filename: str,
    header_meta: dict,
    *,
    object_name: str = "",
) -> list[str]:
    """Infer BT-* type_code from upload path folder or filename token (no hardcoded aliases)."""
    del header_meta  # reserved for future header hints; filename/path are authoritative
    folder = manual_count_folder_from_object_name(object_name or filename)
    if folder:
        folder_code = csv_type_code_for_folder(folder)
        if folder_code:
            return [folder_code]

    name = filename or Path(object_name).name
    token = parse_vehicle_type_token_from_filename(name)
    if token:
        code = vehicle_type_code_from_filename_token(token)
        if code:
            return [code]

    return []


def csv_count_type(movement: str, vehicle_types: list[str]) -> list[str] | None:
    """
    ALG csv_ingest._csv_count_type: a pedestrian movement column (e.g. NEB) always counts
    pedestrians regardless of the file's vehicle-type folder. TMC movement columns
    (NL/NT/…) take on the CSV's own folder/filename-derived vehicle_types instead of a
    hardcoded default.
    """
    if is_peds_movement(movement):
        return ["BT-PEDS"]
    if is_tmc_movement(movement):
        return list(vehicle_types)
    return None


_GCS_APPEND_SUFFIX_RE = re.compile(r"\(\d+\)$")
# <project> <VehicleName>-<location>[-<extra>]: capture only the vehicle name segment.
# e.g. "26-450017 Cars-001" → Cars, "26-450017 Class 1-001" → Class 1, "26-450017 Bikes-001-6" → Bikes
_MANUAL_COUNT_STEM_TYPE_RE = re.compile(r"^(\d{2}-\d{6})\s+(.+?)-(\d{1,3})(?:-\d+)*$")
_MANUAL_COUNT_PROJECT_LOC_ONLY_RE = re.compile(r"^(\d{2}-\d{6})-(\d{3})$")
_BT_TYPE_CODE_MAX_LEN = 32


def _strip_manual_count_stem_suffix(stem: str) -> str:
    """Remove GCS re-upload suffix e.g. Cars-001(9) → Cars-001."""
    return _GCS_APPEND_SUFFIX_RE.sub("", stem or "").strip()


def _normalize_bt_type_code(raw: str | None) -> str | None:
    """Map a raw token to dim_vehicle_type.type_code (BT-NAME)."""
    text_value = str(raw or "").strip()
    if not text_value:
        return None
    upper = text_value.upper()
    body = upper[3:] if upper.startswith("BT-") else upper
    body = collapse_non_alnum_to_dash(body)
    if not body:
        return None
    if body == "TOTAL":
        body = "TOTALS"
    return f"BT-{body}"[:_BT_TYPE_CODE_MAX_LEN]


def parse_vehicle_type_token_from_filename(filename: str) -> str | None:
    """
    Extract the vehicle-type segment from a manual-count CSV basename.

    Examples:
        26-450017 Cars-001.csv → Cars
        26-450017 Class 1-001.csv → Class 1
        26-450017 Single unit-001.csv → Single unit
        26-450017 Bikes-001-6.csv → Bikes
        26-430064 HT-001.csv → HT
        26-040072-003.csv → None
    """
    if not filename:
        return None
    stem = _strip_manual_count_stem_suffix(Path(filename).stem)
    if _MANUAL_COUNT_PROJECT_LOC_ONLY_RE.fullmatch(stem):
        return None
    match = _MANUAL_COUNT_STEM_TYPE_RE.match(stem)
    if not match:
        return None
    token = match.group(2).strip()
    return token or None


def canonical_manual_count_folder_from_token(token: str) -> str:
    """Normalize a filename or path folder segment to a manual_count_folder key."""
    return collapse_non_alnum_to_dash(token.strip())


def vehicle_type_code_from_filename_token(token: str) -> str | None:
    """Map a filename type token to dim_vehicle_type.type_code (BT-*)."""
    return _normalize_bt_type_code(token)


def csv_type_code_for_folder(folder: str | None) -> str | None:
    return _normalize_bt_type_code(folder)


def manual_count_folder_from_object_name(object_name: str) -> str | None:
    """
    Derive the vehicle-type key purely from the uploaded CSV's own name/path — no
    hardcoded vehicle list. The filename token is authoritative (e.g.
    ".../CSV/26-450017 Cars-001.csv" → CARS, never the whole filename); a real vehicle
    sub-folder in the path (Manual-counts/<Folder>/… or CSV/<Folder>/…) is only used as
    a fallback when the filename itself carries no recognizable vehicle-type token.
    """
    norm = object_name.replace("\\", "/")
    basename = Path(norm).name
    token = parse_vehicle_type_token_from_filename(basename)
    if token:
        return canonical_manual_count_folder_from_token(token)

    parts = list(Path(norm).parts)
    last_idx = len(parts) - 1
    for idx, part in enumerate(parts):
        if part.upper() in ("CSV", "MANUAL-COUNTS") and idx + 1 < last_idx:
            folder = canonical_manual_count_folder_from_token(parts[idx + 1])
            if folder:
                return folder
    return None


def apply_manual_count_folder_types(rows: list[dict], object_name: str) -> list[dict]:
    """Stamp BT-* types and manual_count_folder derived from the CSV name/path."""
    folder = manual_count_folder_from_object_name(object_name)
    if not folder:
        return rows
    type_code = csv_type_code_for_folder(folder)
    if not type_code:
        return rows
    out: list[dict] = []
    for row in rows:
        updated = dict(row)
        movement = str(updated.get("movement") or "").strip().upper()
        if is_peds_movement(movement) or is_tmc_movement(movement):
            updated["types"] = [type_code]
        elif updated.get("types") is None:
            updated["types"] = [type_code]
        updated["manual_count_folder"] = folder
        payload = dict(updated.get("payload") or {})
        payload["manual_count_folder"] = folder
        if updated.get("types"):
            payload["count_type"] = updated["types"][0]
        updated["payload"] = payload
        out.append(updated)
    return out


def parse_csv_header_from_bytes(file_bytes: bytes) -> dict:
    """Read metadata lines above the TIME row (location, start date, …)."""
    out: dict = {}
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    for row in reader:
        if not row:
            continue
        key = (row[0] or "").strip().lower()
        if key == "time":
            break
        mapped = CSV_HEADER_KEYS.get(key)
        if mapped:
            out[mapped] = (row[1] if len(row) > 1 else "").strip() or None
    if out.get("start_date"):
        try:
            out["start_date"] = datetime.strptime(out["start_date"], "%m/%d/%Y").date()
        except ValueError:
            out["start_date"] = None
    return out


def json_safe_header(parsed: dict) -> dict:
    out = dict(parsed)
    for key, value in list(out.items()):
        if isinstance(value, date):
            out[key] = value.isoformat()
    return out


def merge_duplicate_header_cell_values(cells: list[str]) -> str:
    """Sum whole-number counts when the TIME row repeats the same column header."""
    if not cells:
        return ""
    if len(cells) == 1:
        return count_cell_text(cells[0])

    total: int | None = None
    saw_non_empty = False
    for raw in cells:
        cell = count_cell_text(raw)
        if not cell:
            continue
        saw_non_empty = True
        kind = classify_count_cell(cell)
        if kind in ("integer", "negative"):
            val = parse_plottable_int(cell)
            if val is not None:
                total = val if total is None else total + val
        elif kind != "empty":
            return cell
    if not saw_non_empty:
        return ""
    return "" if total is None else str(total)


def build_merged_manual_count_row(
    headers: list[str],
    raw_row: list[str],
) -> tuple[dict[str, str], list[str]]:
    """Collapse duplicate headers; sum counts into the first occurrence of each column."""
    unique_movements: list[str] = []
    indices_by_header: dict[str, list[int]] = {}
    for idx, header in enumerate(headers):
        key = (header or "").strip().upper()
        if idx == 0 or not key:
            continue
        if not is_ascii_movement_or_direction(key):
            continue
        if key not in indices_by_header:
            unique_movements.append(key)
        indices_by_header.setdefault(key, []).append(idx)

    merged: dict[str, str] = {"TIME": (raw_row[0] if raw_row else "").strip()}
    for key in unique_movements:
        parts = [raw_row[i] if i < len(raw_row) else "" for i in indices_by_header[key]]
        merged[key] = merge_duplicate_header_cell_values(parts)
    return merged, unique_movements


def find_duplicate_column_header_issues(file_bytes: bytes) -> list[dict[str, Any]]:
    """TIME-row headers that appear more than once (e.g. two SU columns)."""
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    line_no = 0
    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if (raw_row[0] or "").strip().upper() != "TIME":
            continue
        counts: dict[str, int] = {}
        positions: dict[str, list[int]] = {}
        for col_idx, cell in enumerate(raw_row[1:], start=2):
            key = (cell or "").strip().upper()
            if not key:
                continue
            counts[key] = counts.get(key, 0) + 1
            positions.setdefault(key, []).append(col_idx)
        issues: list[dict[str, Any]] = []
        for key, count in counts.items():
            if count > 1:
                cols = ", ".join(f"col {pos}" for pos in positions[key])
                issues.append(
                    {
                        "column": key,
                        "line": line_no,
                        "detail": (
                            f"Duplicate column header ({count}× at {cols}); "
                            "values summed into first column when plotting"
                        ),
                    }
                )
        return issues
    return []


def find_blank_column_header_issues(file_bytes: bytes) -> list[dict[str, Any]]:
    """Blank TIME-row headers that drop count columns from the plot.

    Flags a blank header when:
    - it sits between named headers (e.g. ER, blank, WT — missing WL), or
    - any data row has a non-zero / non-empty value in that column.

    Trailing empty Excel columns after the last named header are ignored when
    they only contain empty cells or zero padding.
    """
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    header_line = 0
    header_cells: list[str] = []
    blank_indices: list[int] = []
    data_rows: list[list[str]] = []
    line_no = 0
    found_header = False

    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if not found_header:
            if (raw_row[0] or "").strip().upper() != "TIME":
                continue
            found_header = True
            header_line = line_no
            header_cells = list(raw_row)
            for idx, cell in enumerate(raw_row[1:], start=1):
                if not (cell or "").strip():
                    blank_indices.append(idx)
            continue
        data_rows.append(raw_row)

    if not blank_indices:
        return []

    last_named_idx = 0
    for idx, cell in enumerate(header_cells):
        if (cell or "").strip():
            last_named_idx = idx

    issues: list[dict[str, Any]] = []
    for idx in blank_indices:
        has_data = any(
            idx < len(row) and cell_has_meaningful_count(row[idx]) for row in data_rows
        )
        # Interior blank: a named movement header exists to the right.
        is_interior = idx < last_named_idx
        if not has_data and not is_interior:
            continue
        col_number = idx + 1
        col_ref = f"col {col_number} ({excel_column_label(col_number)})"
        if is_interior and not has_data:
            detail = (
                f"Row {header_line}, {col_ref}: blank column header "
                "(between named columns; movement not plotted)"
            )
        else:
            detail = (
                f"Row {header_line}, {col_ref}: blank column header; "
                "count values not plotted to database"
            )
        issues.append(
            {
                "column": "(blank)",
                "line": header_line,
                "detail": detail,
            }
        )
    return issues


def iter_manual_count_csv_cells(
    file_bytes: bytes,
) -> list[tuple[int, str, datetime, str, str, dict[str, str], list[str]]]:
    """Yield (line_no, time_str, interval_start, movement, source_cell, source_row, headers)."""
    cells: list[tuple[int, str, datetime, str, str, dict[str, str], list[str]]] = []
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    line_no = 0

    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        merged_row, unique_movements = build_merged_manual_count_row(headers or [], raw_row)
        interval_start = parse_raw_datetime(merged_row.get("TIME", ""))
        if interval_start is None:
            continue

        time_str = merged_row.get("TIME", "")
        for movement_key in unique_movements:
            source_cell = merged_row.get(movement_key, "")
            cells.append(
                (line_no, time_str, interval_start, movement_key, source_cell, merged_row, headers or [])
            )

    return cells


def find_empty_count_cells(file_bytes: bytes) -> list[dict[str, Any]]:
    """Plottable count cells that are blank in the CSV (stored as NULL on plot).

    Rows without a parseable TIME never reach this helper. Zero is valid data and
    is not flagged; only empty / whitespace cells are.
    """
    issues: list[dict[str, Any]] = []
    seen: set[tuple[int, str]] = set()
    for (
        line_no,
        time_str,
        _interval_start,
        movement_key,
        source_cell,
        _merged_row,
        _headers,
    ) in iter_manual_count_csv_cells(file_bytes):
        if not is_plottable_manual_count_column(movement_key):
            continue
        if classify_count_cell(source_cell) != "empty":
            continue
        key = (line_no, movement_key)
        if key in seen:
            continue
        seen.add(key)
        issues.append(
            {
                "line": line_no,
                "time": time_str,
                "column": movement_key,
                "value": "",
            }
        )
    return issues


def find_non_numeric_count_cells(file_bytes: bytes) -> list[dict[str, Any]]:
    """Count cells that are not numbers, split into special-character and text values.

    Plotting stores these as NULL, so the count they carry is lost without any trace
    in tbl_job_trans. "kind" separates ``@``/``#``/``%`` style cells from plain words.
    """
    issues: list[dict[str, Any]] = []
    seen: set[tuple[int, str]] = set()
    for (
        line_no,
        time_str,
        _interval_start,
        movement_key,
        source_cell,
        _merged_row,
        _headers,
    ) in iter_manual_count_csv_cells(file_bytes):
        text = count_cell_text(source_cell)
        if not text or classify_count_cell(source_cell) != "invalid":
            continue
        key = (line_no, movement_key)
        if key in seen:
            continue
        seen.add(key)
        issues.append(
            {
                "line": line_no,
                "time": time_str,
                "column": movement_key,
                "value": text,
                "kind": "special_characters" if count_cell_has_special_characters(text) else "non_numeric",
            }
        )
    return issues


def find_unknown_count_column_headers(file_bytes: bytes) -> list[str]:
    """Column headers after TIME that are not plottable TMC/peds movements (e.g. A+B)."""
    return [str(item.get("column") or "").strip() for item in find_unknown_count_column_issues(file_bytes) if item.get("column")]


def find_unknown_count_column_issues(file_bytes: bytes) -> list[dict[str, Any]]:
    """Unknown headers after TIME with the 1-based spreadsheet line of the TIME row."""
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    line_no = 0
    for raw_row in reader:
        line_no += 1
        if not raw_row:
            continue
        if (raw_row[0] or "").strip().upper() != "TIME":
            continue
        unknown: list[dict[str, Any]] = []
        for cell in raw_row[1:]:
            key = (cell or "").strip().upper()
            if not key:
                continue
            if not is_plottable_manual_count_column(key):
                unknown.append({"column": key, "line": line_no})
        return unknown
    return []


def iter_csv_count_rows_from_bytes(
    file_bytes: bytes,
    header_meta: dict,
    vehicle_types: list[str],
    *,
    object_name: str = "",
    interval_minutes: int | None = None,
) -> list[dict]:
    """One output row per TIME interval × movement column (NL, NT, ST, …)."""
    rows: list[dict] = []
    resolved_interval_minutes = (
        int(interval_minutes)
        if interval_minutes is not None
        else int(header_meta.get("interval_minutes") or infer_interval_minutes_from_csv_bytes(file_bytes))
    )

    for line_no, time_str, interval_start, movement, source_cell, source_row, headers in iter_manual_count_csv_cells(
        file_bytes
    ):
        if not is_plottable_manual_count_column(movement):
            continue
        kind = classify_count_cell(source_cell)
        if kind == "empty":
            count_value = None
        elif kind == "decimal":
            # Store like blank cells: row in DB with null count; validation flags decimal_count_cells.
            count_value = None
        elif kind in ("integer", "negative"):
            count_value = parse_plottable_int(source_cell)
            if count_value is None:
                continue
        else:
            continue

        entry_name, exit_name = movement_entry_exit(movement)
        count_type = csv_count_type(movement, vehicle_types)
        parsed_movement = parse_manual_count_movement(movement)

        rows.append(
            {
                "interval_start": interval_start,
                "movement": movement,
                "entry_name": entry_name,
                "exit_name": exit_name,
                "types": count_type,
                "count_value": count_value,
                "start_frame": None,
                "end_frame": None,
                "payload": {
                    "time": time_str,
                    "movement": movement,
                    "movement_base": (parsed_movement or {}).get("base_tmc"),
                    "approach_leg": (parsed_movement or {}).get("approach_leg"),
                    "turn_leg": (parsed_movement or {}).get("turn_leg"),
                    "count_value": count_value,
                    "count_type": count_type[0] if count_type else None,
                    "source_cell": source_cell,
                    "source_headers": headers,
                    "source_row": source_row,
                    "source_line": line_no,
                    "time_source": "csv_time_column",
                    "interval_minutes": resolved_interval_minutes,
                    "header": header_meta,
                },
            }
        )

    return rows


def parse_csv_for_plot(
    file_bytes: bytes,
    object_name: str = "",
    filename: str = "",
) -> tuple[dict, list[dict]]:
    """Full CSV parse pipeline for db_plotter: header dict + tbl_job_trans-ready row dicts."""
    header, transactions = parse_csv_transactions(file_bytes, object_name=object_name, filename=filename)
    return header, [upload_to_bt_row(txn) for txn in transactions]


def parse_csv_transactions(
    file_bytes: bytes,
    object_name: str = "",
    filename: str = "",
) -> tuple[dict, list[UploadJobTrans]]:
    """Typed CSV parse output for the persist layer."""
    parsed_header = parse_csv_header_from_bytes(file_bytes)
    safe_header = json_safe_header(parsed_header)
    safe_header["interval_minutes"] = infer_interval_minutes_from_csv_bytes(file_bytes)
    name = filename or Path(object_name).name
    vehicle_types = infer_vehicle_types(name, safe_header, object_name=object_name)
    rows = iter_csv_count_rows_from_bytes(
        file_bytes,
        safe_header,
        vehicle_types,
        object_name=object_name,
        interval_minutes=safe_header["interval_minutes"],
    )
    rows = apply_manual_count_folder_types(rows, object_name)
    return safe_header, [bt_row_to_upload(row) for row in rows]


# ── tmc_coversheet_parser.py ──────────────────────────────────────────────────

# Turning-movement columns on Locations List sheets (ALG csv_movement_columns / csv_ingest).
LOCATION_MOVEMENT_COLUMNS = frozenset({
    "NL", "NT", "NR",
    "SL", "ST", "SR",
    "EL", "ET", "ER",
    "WL", "WT", "WR",
    "NU", "SU", "EU", "WU",
})

LOCATIONS_ALIASES: dict[str, set[str]] = {
    "location_number": {
        "location#", "locationno", "locationnumber", "loc#", "locno", "loc", "#", "no",
    },
    "ns_street": {
        "nsstreet", "nsstreetname", "northsouthstreet", "northsouth",
        "nstreet", "mainstreet", "street1", "streeta", "ns",
    },
    "ew_street": {
        "ewstreet", "ewstreetname", "eastweststreet", "eastwest",
        "estreet", "crossstreet", "street2", "streetb", "ew",
    },
    "city": {"city", "municipality", "locationcity"},
    "county": {"county", "loccounty", "locationcounty"},
    "date": {"date", "countdate", "studydate", "daterecorded"},
    "control": {"control", "intersectioncontrol", "trafficcontrol", "signalcontrol"},
    "study_times": {"studytimes", "studytime", "times"},
    "custom_id": {"customid", "custom"},
    "location_notes": {"locationnotes", "notes", "locnotes"},
}


def clean_cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%m/%d/%Y")
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return str(value)
    return re.sub(r"\s+", " ", str(value)).strip()


def norm_header(value: Any) -> str:
    return norm_ascii_header(clean_cell(value))


def field_for_header(value: Any) -> str:
    header = norm_header(value)
    for field, names in LOCATIONS_ALIASES.items():
        if header in names:
            return field
    return ""


def normalize_project_id(raw: str) -> str:
    raw = raw or ""
    match_full = re.search(r"\d{2}-\d{6}-\d{3}", raw)
    if match_full:
        return match_full.group(0)
    match_base = re.search(r"\d{2}-\d{6}", raw)
    if match_base:
        return match_base.group(0)
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 11:
        return f"{digits[:2]}-{digits[2:8]}-{digits[8:11]}"
    if len(digits) >= 8:
        return f"{digits[:2]}-{digits[2:8]}"
    return raw.strip()


def get_project_base(project_id: str) -> str:
    formatted = normalize_project_id(project_id)
    match = re.search(r"\d{2}-\d{6}", formatted)
    return match.group(0) if match else formatted


def parse_location_index(value: Any, *, fallback_index: int | None = None) -> str | None:
    """ALG csv_ingest._parse_location_index — 1 → 001, \"001\" → 001."""
    raw = str(value or "").strip()
    if not raw:
        if fallback_index is not None:
            return f"{fallback_index:03d}"
        return None
    full = re.search(r"\b\d{2}-\d{6}-(\d{3})\b", raw)
    if full:
        return full.group(1)
    trailing = re.search(r"-(\d{3})\b", raw)
    if trailing:
        return trailing.group(1)
    match = re.search(r"\d+", raw)
    if match:
        return f"{int(match.group(0)):03d}"
    if fallback_index is not None:
        return f"{fallback_index:03d}"
    return None


def parse_locations_list_location_number(
    value: Any,
    *,
    fallback_index: int | None = None,
) -> str | None:
    """Resolve 001 from Location # cells like 26-470119-001 or plain 1."""
    raw = str(value or "").strip()
    if not raw:
        if fallback_index is not None:
            return f"{fallback_index:03d}"
        return None
    full = re.search(r"\d{2}-\d{6}-(\d{3})\b", raw)
    if full:
        return full.group(1)
    trailing = re.search(r"-(\d{3})\b", raw)
    if trailing:
        return trailing.group(1)
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 3:
        return f"{int(digits[-3:]):03d}"
    return parse_location_index(value, fallback_index=fallback_index)


def parse_location_count(value: Any) -> int:
    """ALG csv_ingest._parse_location_count — movement cell to int (blank → 0)."""
    try:
        if value is None:
            return 0
        text = str(value).strip()
        if not text:
            return 0
        return int(float(text))
    except ValueError:
        return 0


def parse_locations_list_cover_metadata(
    *,
    nrows: int,
    cell_value,
) -> dict[str, str | None]:
    """Read project/city/company rows above the Locations List table header."""
    metadata: dict[str, str | None] = {}
    for row_idx in range(nrows):
        label = norm_header(cell_value(row_idx, 0))
        value = clean_cell(cell_value(row_idx, 1))
        if not label:
            continue
        val = value or None
        if label in {"project", "projectnumber", "projectno", "projectid", "project#"}:
            metadata["project"] = val
        elif label == "city":
            metadata["city"] = val
        elif label == "company":
            metadata["company"] = val
        elif label == "contact":
            metadata["contact"] = val
        elif label in {"projectcreationdate", "createdate"}:
            metadata["project_creation_date"] = val
        elif label in {"hardduedate", "duedate"}:
            metadata["hard_due_date"] = val
        elif label == "county":
            metadata["county"] = val
        elif label == "servicetype":
            metadata["service_type"] = val
    return metadata


def parse_manual_count_location_index(
    filename: str,
    header_meta: dict | None = None,
) -> str | None:
    """
    Resolve location index for a manual-count CSV from filename or header.

    Examples:
        26-430064 Cars-001.csv → 001
        26-430064 Cars-001(9).csv → 001  (GCS re-upload suffix)
        26-040072-003.csv → 003
        location: 1 in CSV header → 001
    """
    stem = _strip_manual_count_stem_suffix(Path(filename).stem)
    full = re.search(r"\b(\d{2}-\d{6})-(\d{3})\b", stem)
    if full:
        return full.group(2)
    trailing = re.search(r"-(\d{3})$", stem)
    if trailing:
        return trailing.group(1)
    if header_meta:
        location_code = header_meta.get("location_code")
        return parse_locations_list_location_number(location_code) or parse_location_index(location_code)
    return None


def build_dim_loc_payload(
    location_index: str,
    *,
    source: str = "locations_list",
    source_file: str | None = None,
) -> dict[str, Any]:
    """ALG dim_loc.payload shape for location_index lookups."""
    return {
        "location_index": location_index,
        "source": source,
        **({"source_file": source_file} if source_file else {}),
    }


def get_manual_count_project_base(filename: str) -> str:
    """Project base (e.g. 26-430064) from a manual-count filename."""
    match = re.search(r"\d{2}-\d{6}", filename)
    return match.group(0) if match else ""


def get_locations_list_project_base(filename: str) -> str:
    return get_manual_count_project_base(filename)


def resolve_manual_count_project_code(
    filename: str,
    destination_prefix: str,
    *,
    file_label: str = "file",
) -> tuple[str | None, str | None]:
    """
    Prefer project base from the uploaded filename; fall back to upload path.
    Returns (project_code, warning_if_path_mismatch).
    """
    file_base = get_manual_count_project_base(filename)
    path_base = get_project_base(destination_prefix.replace("/", "-"))
    warning: str | None = None
    if file_base and path_base and file_base != path_base:
        warning = (
            f"{file_label} is for {file_base}, upload path is {path_base}; "
            f"plotting under {file_base} from filename."
        )
    code = file_base or path_base or None
    return code, warning


def format_date(value: Any, datemode: int | None = None) -> str:
    if value in ("", None):
        return ""
    if isinstance(value, datetime):
        return value.strftime("%m/%d/%Y")
    if datemode is not None and isinstance(value, (int, float)):
        try:
            import xlrd

            return xlrd.xldate_as_datetime(value, datemode).strftime("%m/%d/%Y")
        except Exception:
            pass
    return clean_cell(value)


def build_locations_result(
    *,
    formatted_project_id: str,
    target_location_number: str,
    ns_street: str,
    ew_street: str,
    city: str,
    county: str = "",
    control: str,
    date_value: str,
    study_times: str = "",
    custom_id: str = "",
    location_notes: str = "",
    movements: dict[str, int] | None = None,
    sheet_metadata: dict[str, str | None] | None = None,
) -> dict[str, Any]:
    location = f"{ns_street} & {ew_street}".strip(" &")
    return {
        "project_id": formatted_project_id,
        "project_base": get_project_base(formatted_project_id),
        "location_number": target_location_number,
        "location": location,
        "city": city,
        "county": county,
        "control": control,
        "north_south_street": ns_street,
        "east_west_street": ew_street,
        "street_header_ns": ns_street,
        "street_header_ew": ew_street,
        "street_header_display": location,
        "date": date_value,
        "date_range": date_value,
        "study_times": study_times,
        "custom_id": custom_id,
        "location_notes": location_notes,
        "movements": dict(movements or {}),
        "sheet_metadata": dict(sheet_metadata or {}),
    }


def locations_result_to_dim_loc_fields(result: dict[str, Any]) -> dict[str, str | None]:
    """Map ALG parse dict → dim_loc columns."""
    return {
        "loc_city": result.get("city") or None,
        "loc_county": result.get("county") or None,
        "loc_street_ns": result.get("north_south_street") or None,
        "loc_street_ew": result.get("east_west_street") or None,
    }


def locations_result_payload(result: dict[str, Any]) -> dict[str, Any]:
    """Fields not stored on dim_loc columns (stored in tbl_proj_details.detail_desc)."""
    return {
        "project_id": result.get("project_id"),
        "project_base": result.get("project_base"),
        "location_number": result.get("location_number"),
        "location": result.get("location"),
        "county": result.get("county"),
        "control": result.get("control"),
        "date": result.get("date"),
        "date_range": result.get("date_range"),
        "street_header_display": result.get("street_header_display"),
        "study_times": result.get("study_times"),
        "custom_id": result.get("custom_id"),
        "location_notes": result.get("location_notes"),
        "movements": result.get("movements") or {},
        "sheet_metadata": result.get("sheet_metadata") or {},
    }


def locations_dim_loc_payload(
    result: dict[str, Any],
    *,
    source_file: str | None = None,
) -> dict[str, Any]:
    """ALG csv_ingest dim_loc.payload shape (movements + sheet metadata)."""
    loc_num = result.get("location_number") or ""
    location_index = parse_locations_list_location_number(loc_num) or loc_num
    payload: dict[str, Any] = {
        "location_index": location_index,
        "source": "locations_list",
        "control": (result.get("control") or "").strip() or None,
        "study_date": (result.get("date") or "").strip() or None,
        "study_times": (result.get("study_times") or "").strip() or None,
        "custom_id": (result.get("custom_id") or "").strip() or None,
        "location_notes": (result.get("location_notes") or "").strip() or None,
        "movements": result.get("movements") or {},
        "metadata": result.get("sheet_metadata") or {},
    }
    if source_file:
        payload["source_file"] = source_file
    return payload


def _build_locations_row_result(
    *,
    project_base: str,
    read_field,
    read_movement,
    sheet_metadata: dict[str, str | None],
    fallback_index: int,
    datemode: int | None = None,
) -> dict[str, Any] | None:
    raw_loc = clean_cell(read_field("location_number"))
    if not raw_loc:
        return None

    loc_num = parse_locations_list_location_number(raw_loc, fallback_index=fallback_index)
    if not loc_num:
        return None

    formatted_project_id = f"{project_base}-{loc_num}" if project_base else loc_num
    city = clean_cell(read_field("city")) or (sheet_metadata.get("city") or "")
    county = clean_cell(read_field("county")) or (sheet_metadata.get("county") or "")
    movements = {code: parse_location_count(read_movement(code)) for code in LOCATION_MOVEMENT_COLUMNS}

    return build_locations_result(
        formatted_project_id=formatted_project_id,
        target_location_number=loc_num,
        ns_street=clean_cell(read_field("ns_street")),
        ew_street=clean_cell(read_field("ew_street")),
        city=city,
        county=county,
        control=clean_cell(read_field("control")),
        date_value=format_date(read_field("date"), datemode),
        study_times=clean_cell(read_field("study_times")),
        custom_id=clean_cell(read_field("custom_id")),
        location_notes=clean_cell(read_field("location_notes")),
        movements=movements,
        sheet_metadata=sheet_metadata,
    )


def _parse_locations_sheet_openpyxl(ws, project_base: str) -> list[dict[str, Any]]:
    header_row_idx, col_map, movement_map = _find_openpyxl_header_row(ws)

    def cover_cell(row_idx: int, col_idx: int) -> Any:
        return ws.cell(row=row_idx, column=col_idx + 1).value

    sheet_metadata = parse_locations_list_cover_metadata(
        nrows=max(0, header_row_idx - 1),
        cell_value=lambda row_idx, col_idx: cover_cell(row_idx + 1, col_idx),
    )

    results: list[dict[str, Any]] = []
    data_row_num = 0
    for row_idx in range(header_row_idx + 1, (ws.max_row or 0) + 1):
        data_row_num += 1

        def read_field(key: str) -> Any:
            col = col_map.get(key)
            return ws.cell(row=row_idx, column=col).value if col else ""

        def read_movement(code: str) -> Any:
            col = movement_map.get(code)
            return ws.cell(row=row_idx, column=col).value if col else ""

        row = _build_locations_row_result(
            project_base=project_base,
            read_field=read_field,
            read_movement=read_movement,
            sheet_metadata=sheet_metadata,
            fallback_index=data_row_num,
        )
        if row:
            results.append(row)
    return results


def parse_all_locations_rows_xlsx(file_bytes: bytes, project_base: str) -> list[dict[str, Any]]:
    from app.ingest.readers.excel_sheets import load_workbook_all_sheets

    wb = load_workbook_all_sheets(file_bytes, data_only=True)
    results: list[dict[str, Any]] = []
    header_errors: list[str] = []
    try:
        for ws in wb.worksheets:
            try:
                results.extend(_parse_locations_sheet_openpyxl(ws, project_base))
            except ValueError as exc:
                header_errors.append(str(exc))
    finally:
        wb.close()
    if results:
        return results
    if header_errors:
        raise ValueError(header_errors[0])
    raise ValueError(
        "Could not find the Locations List header row. "
        "Expected columns for Location #, NS Street, and EW Street."
    )


def _parse_locations_sheet_xlrd(sheet, project_base: str, *, datemode: int) -> list[dict[str, Any]]:
    header_row_idx, col_map, movement_map = _find_xlrd_header_row(sheet)

    sheet_metadata = parse_locations_list_cover_metadata(
        nrows=header_row_idx,
        cell_value=lambda row_idx, col_idx: sheet.cell_value(row_idx, col_idx),
    )

    results: list[dict[str, Any]] = []
    for row_idx in range(header_row_idx + 1, sheet.nrows):
        data_row_num = row_idx - header_row_idx

        def read_field(key: str) -> Any:
            col = col_map.get(key)
            return sheet.cell_value(row_idx, col) if col is not None else ""

        def read_movement(code: str) -> Any:
            col = movement_map.get(code)
            return sheet.cell_value(row_idx, col) if col is not None else ""

        row = _build_locations_row_result(
            project_base=project_base,
            read_field=read_field,
            read_movement=read_movement,
            sheet_metadata=sheet_metadata,
            fallback_index=data_row_num,
            datemode=datemode,
        )
        if row:
            results.append(row)
    return results


def parse_all_locations_rows_xls(file_bytes: bytes, project_base: str) -> list[dict[str, Any]]:
    import xlrd

    wb = xlrd.open_workbook(file_contents=file_bytes)
    results: list[dict[str, Any]] = []
    header_errors: list[str] = []
    for sheet in wb.sheets():
        try:
            results.extend(_parse_locations_sheet_xlrd(sheet, project_base, datemode=wb.datemode))
        except ValueError as exc:
            header_errors.append(str(exc))
    if results:
        return results
    if header_errors:
        raise ValueError(header_errors[0])
    raise ValueError(
        "Could not find the Locations List header row. "
        "Expected columns for Location #, NS Street, and EW Street."
    )


def _header_maps_from_cells(
    cells: list[tuple[int, Any]],
) -> tuple[dict[str, int], dict[str, int]]:
    """Map known fields and movement codes to 1-based (openpyxl) column indexes."""
    field_map: dict[str, int] = {}
    movement_map: dict[str, int] = {}
    for col_idx, value in cells:
        field = field_for_header(value)
        if field:
            field_map[field] = col_idx
            continue
        movement = norm_header(value).upper()
        if movement in LOCATION_MOVEMENT_COLUMNS:
            movement_map[movement] = col_idx
    return field_map, movement_map


def _find_openpyxl_header_row(ws) -> tuple[int, dict[str, int], dict[str, int]]:
    best_row = -1
    best_field_map: dict[str, int] = {}
    best_movement_map: dict[str, int] = {}
    for row in ws.iter_rows():
        cells = [(cell.column, cell.value) for cell in row if clean_cell(cell.value)]
        field_map, movement_map = _header_maps_from_cells(cells)
        if len(field_map) > len(best_field_map):
            best_row = row[0].row
            best_field_map = field_map
            best_movement_map = movement_map
        if {"location_number", "ns_street", "ew_street"}.issubset(field_map):
            return row[0].row, field_map, movement_map
    if best_field_map:
        return best_row, best_field_map, best_movement_map
    raise ValueError(
        "Could not find the Locations List header row. "
        "Expected columns for Location #, NS Street, and EW Street."
    )


def _find_xlrd_header_row(sheet) -> tuple[int, dict[str, int], dict[str, int]]:
    best_row = -1
    best_field_map: dict[str, int] = {}
    best_movement_map: dict[str, int] = {}
    for row_idx in range(sheet.nrows):
        cells = [
            (col_idx, sheet.cell_value(row_idx, col_idx))
            for col_idx in range(sheet.ncols)
            if clean_cell(sheet.cell_value(row_idx, col_idx))
        ]
        field_map, movement_map = _header_maps_from_cells(cells)
        if len(field_map) > len(best_field_map):
            best_row = row_idx
            best_field_map = field_map
            best_movement_map = movement_map
        if {"location_number", "ns_street", "ew_street"}.issubset(field_map):
            return row_idx, field_map, movement_map
    if best_field_map:
        return best_row, best_field_map, best_movement_map
    raise ValueError(
        "Could not find the Locations List header row. "
        "Expected columns for Location #, NS Street, and EW Street."
    )


def resolve_locations_list_project_code(
    filename: str,
    destination_prefix: str,
    *,
    plot_project_code: str | None = None,
) -> tuple[str | None, str | None]:
    """
    Project for dim_loc rows from a Locations List.

    Filename project codes are ignored when plot_project_code is set (dominant CSV
    project from the upload batch) or when the upload path already has a project base.
    """
    path_base = get_project_base(destination_prefix.replace("/", "-"))
    file_base = get_locations_list_project_base(filename)

    if plot_project_code:
        code = get_project_base(plot_project_code) or plot_project_code.strip() or None
    elif path_base:
        code = path_base
    else:
        code = file_base or None

    warning: str | None = None
    if file_base and code and file_base != code:
        warning = (
            f"Locations List filename references {file_base}; plotting under {code}."
        )
    return code, warning


def parse_locations_list_bytes(
    file_bytes: bytes,
    filename: str,
    project_base: str,
) -> list[dict[str, Any]]:
    suffix = Path(filename).suffix.lower()
    if suffix == ".xls":
        return parse_all_locations_rows_xls(file_bytes, project_base)
    return parse_all_locations_rows_xlsx(file_bytes, project_base)
