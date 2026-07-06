"""Validate BT manual-count CSV bytes before upload (same parser as plot)."""

from __future__ import annotations

import base64
import binascii
import csv
from pathlib import Path

from app.bt.bt_parse import parse_csv_for_plot

_BINARY_SCAN_BYTES = 65536


def _binary_corruption_message(file_bytes: bytes) -> str | None:
    if b"\x00" in file_bytes[: min(len(file_bytes), _BINARY_SCAN_BYTES)]:
        return "Corrupted or invalid CSV (binary content detected)."
    return None


def validate_manual_count_csv_bytes(
    file_bytes: bytes,
    *,
    object_name: str,
) -> tuple[bool, list[str], int]:
    """
    Returns (ok, errors, row_count).

    Pre-upload check: corruption only (binary, UTF-8, malformed CSV syntax).
    Unplottable data (invalid TIME, no count rows) is allowed here and surfaced
    later in DB Check (validate-job-trans) from tbl_job_trans when rows were plotted.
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
