"""Validate BT manual-count CSV bytes before upload (same parser as plot)."""

from __future__ import annotations

import base64
import binascii
import csv
from pathlib import Path

from app.bt.bt_parse import find_unparseable_time_rows, parse_csv_for_plot

_BINARY_SCAN_BYTES = 65536
_MAX_REPORTED_TIME_ROWS = 5


def _binary_corruption_message(file_bytes: bytes) -> str | None:
    if b"\x00" in file_bytes[: min(len(file_bytes), _BINARY_SCAN_BYTES)]:
        return "Corrupted or invalid CSV (binary content detected)."
    return None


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

    samples = [
        f"line {row['line']}: {row['time']}"
        for row in rows[:_MAX_REPORTED_TIME_ROWS]
        if str(row.get("time") or "").strip()
    ]
    more = len(rows) - len(samples)
    suffix = f" (+{more} more)" if more > 0 else ""
    return [
        f"{len(rows)} row(s) have an invalid TIME format and will not be stored "
        f"in the database — {', '.join(samples)}{suffix}."
    ]


def validate_manual_count_csv_bytes(
    file_bytes: bytes,
    *,
    object_name: str,
) -> tuple[bool, list[str], int]:
    """
    Returns (ok, errors, row_count).

    Pre-upload check: corruption only (binary, UTF-8, malformed CSV syntax).
    Unplottable data (invalid TIME, no count rows) does not block the upload; it is
    reported separately by invalid_time_format_warnings().
    """
    name = Path(object_name).name
    if not name.lower().endswith(".csv"):
        return False, ["Not a CSV file."], 0
    if not file_bytes.strip():
        return False, ["File is empty."], 0

    corrupt = _binary_corruption_message(file_bytes)
    if corrupt:
        return False, [corrupt], 0

    row_count = 0
    try:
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
