"""Validate BT manual-count CSV bytes before upload (same parser as plot)."""

from __future__ import annotations

import base64
import binascii
from pathlib import Path

from app.services.alg_parity import parse_csv_for_plot


def validate_manual_count_csv_bytes(
    file_bytes: bytes,
    *,
    object_name: str,
) -> tuple[bool, list[str], int]:
    """
    Returns (ok, errors, row_count).
    Uses the same parse pipeline as db_plotter plot_csv_file.
    """
    errors: list[str] = []
    name = Path(object_name).name
    if not name.lower().endswith(".csv"):
        return False, ["Not a CSV file."], 0
    if not file_bytes.strip():
        return False, ["File is empty."], 0

    try:
        _header, rows = parse_csv_for_plot(file_bytes, object_name=object_name, filename=name)
    except Exception as exc:
        return False, [str(exc)], 0

    if not rows:
        errors.append("No count rows found after the header (check TIME and movement columns).")
        return False, errors, 0

    return True, [], len(rows)


def decode_validation_b64(content_b64: str) -> bytes:
    try:
        return base64.b64decode(content_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"Invalid base64 payload: {exc}") from exc
