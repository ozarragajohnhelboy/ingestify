"""Validate BT manual-count CSV bytes before upload (same parser as plot)."""

from __future__ import annotations

import base64
import binascii
import csv
import io
import re
from pathlib import Path

from app.bt.bt_parse import (
    csv_bytes_have_meaningful_cell_content,
    find_blank_column_header_issues,
    find_duplicate_time_rows,
    find_empty_count_cells,
    find_non_numeric_count_cells,
    find_unknown_count_column_issues,
    find_unparseable_time_rows,
    parse_csv_for_plot,
)

_BINARY_SCAN_BYTES = 65536
_MAX_REPORTED_TIME_ROWS = 5
_MAX_REPORTED_COUNT_CELLS = 5

# Office/binary containers often renamed .csv — no NUL bytes, so null-scan alone misses them.
_ZIP_LOCAL_HEADER = b"PK\x03\x04"
_ZIP_EMPTY = b"PK\x05\x06"
_ZIP_SPANNED = b"PK\x07\x08"
_OLE_CFB_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


def _binary_corruption_message(file_bytes: bytes) -> str | None:
    sample = file_bytes[: min(len(file_bytes), _BINARY_SCAN_BYTES)]
    if b"\x00" in sample:
        return "Corrupted or invalid CSV (binary content detected)."
    if sample.startswith((_ZIP_LOCAL_HEADER, _ZIP_EMPTY, _ZIP_SPANNED, _OLE_CFB_MAGIC)):
        return "Corrupted or invalid CSV (binary content detected)."
    # Garbled binary often has many C0 controls even when UTF-8-decodable and NUL-free.
    probe = sample[:4096]
    if len(probe) >= 64:
        weird = sum(1 for b in probe if (b < 32 and b not in (9, 10, 13)) or b == 127)
        if weird / len(probe) > 0.3:
            return "Corrupted or invalid CSV (binary content detected)."
    return None


def csv_has_time_header(file_bytes: bytes) -> bool:
    """True when a Microtally-style TIME header row is present."""
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    for raw_row in reader:
        if raw_row and (raw_row[0] or "").strip().upper() == "TIME":
            return True
    return False


def invalid_time_format_warnings(file_bytes: bytes) -> list[str]:
    """Warn about TIME cells no accepted format can parse (rows are skipped on plot).

    DB Check reads tbl_job_trans, so these rows are invisible there — they never
    reach the database. The upload screen is the only place they can be reported.
    """
    try:
        rows = find_unparseable_time_rows(file_bytes)
    except (UnicodeDecodeError, csv.Error):
        return []
    if not rows:
        return []

    samples: list[str] = []
    for row in rows[:_MAX_REPORTED_TIME_ROWS]:
        line = row.get("line")
        time_val = str(row.get("time") or "").strip() or "(blank)"
        samples.append(f"line {line}: {time_val}")
    more = len(rows) - len(samples)
    suffix = f" (+{more} more)" if more > 0 else ""
    return [
        f"{len(rows)} row(s) have an invalid or missing TIME value and will not be stored "
        f"in the database — {', '.join(samples)}{suffix}."
    ]


def _empty_count_column_summary(cells: list[dict]) -> str:
    """Compact per-column summary (counts + line span) — no per-cell enumeration."""
    by_column: dict[str, list[int]] = {}
    for cell in cells:
        column = str(cell.get("column") or "").strip() or "(blank)"
        by_column.setdefault(column, [])
        line = cell.get("line")
        if isinstance(line, int):
            by_column[column].append(line)
    parts: list[str] = []
    for column in sorted(by_column):
        lines = sorted(by_column[column])
        count = len(lines) if lines else len(by_column[column])
        if len(lines) >= 2:
            span = f"lines {lines[0]}-{lines[-1]}"
        elif len(lines) == 1:
            span = f"line {lines[0]}"
        else:
            span = ""
        label = f"{column} ({count}" + (f", {span}" if span else "") + ")"
        parts.append(label)
    return "; ".join(parts)


def empty_count_cell_warnings(file_bytes: bytes) -> list[str]:
    """Warn about blank/null count cells that will be stored as missing data."""
    try:
        cells = find_empty_count_cells(file_bytes)
    except (UnicodeDecodeError, csv.Error):
        return []
    if not cells:
        return []

    summary = _empty_count_column_summary(cells)
    detail = f" — {summary}" if summary else ""
    return [
        f"{len(cells)} count cell(s) are empty or missing and will be stored as null "
        f"in the database{detail}."
    ]


def non_numeric_count_warnings(file_bytes: bytes) -> list[str]:
    """Warn about count cells that hold special characters or plain text.

    Plotting writes these cells as NULL, so nothing in tbl_job_trans shows that a count
    was dropped. The upload screen has to report them from the file itself.
    """
    try:
        cells = find_non_numeric_count_cells(file_bytes)
    except (UnicodeDecodeError, csv.Error):
        return []
    if not cells:
        return []

    warnings: list[str] = []
    for kind, label in (
        ("special_characters", "special characters"),
        ("non_numeric", "non-numeric text"),
    ):
        matched = [cell for cell in cells if cell["kind"] == kind]
        if not matched:
            continue
        samples = [
            f"line {cell['line']} {cell['column']}: {cell['value']}"
            for cell in matched[:_MAX_REPORTED_COUNT_CELLS]
        ]
        more = len(matched) - len(samples)
        suffix = f" (+{more} more)" if more > 0 else ""
        warnings.append(
            f"{len(matched)} count cell(s) contain {label} and will not be stored "
            f"in the database — {', '.join(samples)}{suffix}."
        )
    return warnings


def blank_column_header_warnings(file_bytes: bytes) -> list[str]:
    """Warn about blank TIME-row headers that still carry count data (skipped on plot)."""
    try:
        issues = find_blank_column_header_issues(file_bytes)
    except (UnicodeDecodeError, csv.Error):
        return []
    if not issues:
        return []

    samples = [
        f"line {item['line']}: {item.get('detail') or 'blank header'}"
        for item in issues[:_MAX_REPORTED_COUNT_CELLS]
    ]
    more = len(issues) - len(samples)
    suffix = f" (+{more} more)" if more > 0 else ""
    return [
        f"{len(issues)} blank column header(s) have count values that will not be stored "
        f"in the database — {', '.join(samples)}{suffix}."
    ]


def duplicate_time_row_warnings(file_bytes: bytes) -> list[str]:
    """Warn about duplicate TIME rows that plot skips after the first."""
    try:
        rows = find_duplicate_time_rows(file_bytes)
    except (UnicodeDecodeError, csv.Error):
        return []
    if not rows:
        return []
    samples = [
        f"line {row.get('line')}: {row.get('time')}"
        for row in rows[:_MAX_REPORTED_TIME_ROWS]
        if str(row.get("time") or "").strip()
    ]
    more = len(rows) - len(samples)
    suffix = f" (+{more} more)" if more > 0 else ""
    return [
        f"{len(rows)} duplicate TIME row(s) will not be stored in the database — "
        f"{', '.join(samples)}{suffix}."
    ]


def unknown_column_warnings(file_bytes: bytes) -> list[str]:
    """Warn about count columns that are not plottable TMC/peds movements."""
    try:
        issues = find_unknown_count_column_issues(file_bytes)
    except (UnicodeDecodeError, csv.Error):
        return []
    if not issues:
        return []
    columns = sorted(
        {
            str(item.get("column") or "").strip()
            for item in issues
            if str(item.get("column") or "").strip()
        }
    )
    if not columns:
        return []
    preview = columns[:_MAX_REPORTED_COUNT_CELLS]
    more = len(columns) - len(preview)
    suffix = f" (+{more} more)" if more > 0 else ""
    return [
        f"{len(columns)} unknown column(s) will not be plotted to the database — "
        f"{', '.join(preview)}{suffix}."
    ]


def upload_content_warnings(file_bytes: bytes) -> list[str]:
    """Non-blocking findings for data the plot silently drops or stores as null."""
    return [
        *invalid_time_format_warnings(file_bytes),
        *empty_count_cell_warnings(file_bytes),
        *non_numeric_count_warnings(file_bytes),
        *blank_column_header_warnings(file_bytes),
        *duplicate_time_row_warnings(file_bytes),
        *unknown_column_warnings(file_bytes),
    ]


def validate_manual_count_csv_bytes(
    file_bytes: bytes,
    *,
    object_name: str,
) -> tuple[bool, list[str], int]:
    """
    Returns (ok, errors, row_count).

    Pre-upload check: corruption (binary, UTF-8, malformed CSV) and required TIME header.
    Unplottable or missing data (invalid TIME cells, empty counts, special characters,
    non-numeric counts) does not block the upload; it is reported separately by
    upload_content_warnings().
    """
    name = Path(object_name).name
    if not name.lower().endswith(".csv"):
        return False, ["Not a CSV file."], 0
    if not file_bytes.strip():
        return False, ["File is empty."], 0
    if not csv_bytes_have_meaningful_cell_content(file_bytes):
        return False, ["File is empty."], 0

    corrupt = _binary_corruption_message(file_bytes)
    if corrupt:
        return False, [corrupt], 0

    row_count = 0
    try:
        if not csv_has_time_header(file_bytes):
            return False, ["Missing required TIME header row."], 0
        _header, rows = parse_csv_for_plot(file_bytes, object_name=object_name, filename=name)
        row_count = len(rows)
    except UnicodeDecodeError:
        return False, ["Corrupted or unreadable CSV (not valid UTF-8 text)."], 0
    except csv.Error as exc:
        return False, [f"Corrupted or malformed CSV: {exc}"], 0
    except Exception as exc:
        msg = str(exc).strip() or "Could not parse CSV."
        lowered = msg.lower()
        if "codec" in lowered or "decode" in lowered or "utf-8" in lowered:
            msg = "Corrupted or unreadable CSV (not valid UTF-8 text)."
        return False, [msg], 0

    return True, [], row_count


def decode_validation_b64(content_b64: str) -> bytes:
    try:
        return base64.b64decode(content_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"Invalid base64 payload: {exc}") from exc


def validate_plottable_csv_path_name(
    object_name: str,
    *,
    expected_project_code: str | None = None,
) -> tuple[bool, list[str]]:
    """Pre-upload check: plottable path + project ID in filename/folders only (no file bytes)."""
    from app.text_chars import _UNICODE_ALNUM

    path = str(object_name or "").replace("\\", "/").strip()
    if not path.lower().endswith(".csv"):
        return False, ["Not a CSV file."]

    file_name = path.rsplit("/", 1)[-1]

    def _code_from_name(name: str) -> str | None:
        digit = re.search(r"\d{2}-\d{6}(?!\d)", name, re.IGNORECASE)
        if digit:
            return digit.group(0).upper()
        alpha = re.search(rf"\d{{2}}-{_UNICODE_ALNUM}{{6}}(?=[^\w_]|$)", name, re.IGNORECASE)
        return alpha.group(0).upper() if alpha else None

    def _code_from_upload_path() -> str | None:
        code = _code_from_name(file_name)
        if code:
            return code
        for segment in path.split("/"):
            if not segment or segment == file_name:
                continue
            digit = re.match(r"^(\d{2}-\d{6})(?!\d)", segment, re.IGNORECASE)
            if digit:
                return digit.group(1).upper()
            exact = re.match(
                rf"^(\d{{2}}-{_UNICODE_ALNUM}{{6}})(?:-{_UNICODE_ALNUM}+)?$",
                segment,
                re.IGNORECASE,
            )
            if exact:
                return exact.group(1).upper()
        return None

    code = _code_from_upload_path()
    if not code:
        return False, ["No project ID (YY-NNNNNN) in filename or folder path."]

    if expected_project_code:
        expected_raw = expected_project_code.strip()
        expected = _code_from_name(expected_raw)
        if not expected:
            digit = re.search(r"\d{2}-\d{6}(?!\d)", expected_raw, re.IGNORECASE)
            expected = digit.group(0).upper() if digit else expected_raw.upper()
        if expected and code.upper() != expected.upper():
            return False, [f"Project ID in path ({code}) does not match {expected}."]

    return True, []
