"""Detect BT / MetroCount raw exports mis-uploaded to Final Deliverable."""

from __future__ import annotations

import csv
import io

from app.bt.bt_movement_columns import is_plottable_manual_count_column
from app.bt.bt_parse import CSV_HEADER_KEYS
from app.ingest.file_roles import file_ext
from app.text_chars import decode_text_bytes, norm_ascii_header


RAW_BT_CSV_MESSAGE = (
    "This file looks like a BT manual-count CSV. "
    "Upload it from Raw file upload (BT), not Final Deliverable upload."
)
RAW_MC_EXPORT_MESSAGE = (
    "This file looks like a MetroCount TXT/PRN export. "
    "Upload it from Raw file upload (MetroCount), not Final Deliverable upload."
)


def _sample_lines(payload: bytes, *, max_lines: int = 40) -> list[str]:
    text = decode_text_bytes(payload[:256_000])
    return [line.strip() for line in text.splitlines() if line.strip()][:max_lines]


def _looks_like_bt_manual_count_csv(payload: bytes) -> bool:
    try:
        text = payload[:128_000].decode("utf-8-sig", errors="replace")
    except Exception:
        return False
    lower = text.lower()
    header_hits = sum(1 for key in CSV_HEADER_KEYS if key in lower)
    if header_hits >= 2:
        return True
    reader = csv.reader(io.StringIO(text))
    for idx, row in enumerate(reader):
        if idx > 8:
            break
        if not row:
            continue
        normalized = {norm_ascii_header(cell) for cell in row if str(cell or "").strip()}
        if any(is_plottable_manual_count_column(cell) for cell in row if str(cell or "").strip()):
            return True
        if {"time", "date"} <= normalized or "time" in normalized:
            movement_cols = sum(1 for cell in row if is_plottable_manual_count_column(str(cell or "")))
            if movement_cols >= 2:
                return True
    return False


def _looks_like_metrocount_export(payload: bytes) -> bool:
    from app.metrocount.mc_parse import (
        _is_two_tube_data_row,
        _looks_like_class_prn,
        _looks_like_two_tube_header,
    )

    lines = _sample_lines(payload)
    if not lines:
        return False
    window = lines[:20]
    if any(line.startswith("*BEGIN") for line in lines[:5]):
        return True
    if any(line.startswith("*CLASS") for line in window):
        return True
    if _looks_like_class_prn(window) or _looks_like_class_prn(lines[:40]):
        return True
    if _looks_like_two_tube_header(window):
        return True
    blob = "\n".join(window).lower()
    if "metrocount traffic executive" in blob or "event list report" in blob:
        return True
    if any(_is_two_tube_data_row(line) for line in window):
        return True
    return False


def deliverable_raw_upload_error(filename: str, payload: bytes) -> str | None:
    """Return a user-facing error when the bytes belong on Raw upload, not Deliverable."""
    ext = file_ext(filename)
    if ext == ".csv" and _looks_like_bt_manual_count_csv(payload):
        return RAW_BT_CSV_MESSAGE
    if ext == ".prn" and _looks_like_metrocount_export(payload):
        return RAW_MC_EXPORT_MESSAGE
    return None
