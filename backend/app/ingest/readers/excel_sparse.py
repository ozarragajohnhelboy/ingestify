"""Detect and slim Excel workbooks with inflated empty used-ranges.

Some client templates (notably NYCDOT Bikes/Peds custom) save formatting across
entire columns down to ~row 1,048,576. The OOXML sheet can be hundreds of MB
while only a few hundred rows hold values. Openpyxl's non-read-only loader then
times out or OOMs before any parser runs.

This module:
1. Detects sparse padding cheaply from the zip (dimension + sheet XML size)
2. Rebuilds a content-only .xlsx from value cells only (read_only stream)
"""

from __future__ import annotations

import io
import logging
import re
import zipfile
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger(__name__)

# Declared used-range taller than this → candidate for sparse padding.
_SPARSE_DIM_ROW_THRESHOLD = 5_000
# Uncompressed worksheet XML larger than this (with tall dimension) → slim.
_SPARSE_SHEET_XML_BYTES = 2 * 1024 * 1024
# Stop after this many consecutive empty rows once content has been seen.
_TRAILING_EMPTY_STREAK = 80
# Hard safety cap while streaming a padded sheet.
_STREAM_ROW_CAP = 50_000

_DIMENSION_RE = re.compile(rb'<dimension[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"')
_SHEET_XML_RE = re.compile(r"^xl/worksheets/sheet\d+\.xml$", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class SparsePadInfo:
    """Summary of an inflated Excel used-range."""

    sheet_path: str
    dimension: str
    declared_rows: int
    declared_cols: int
    sheet_xml_bytes: int


def _col_letters_to_index(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        if not ("A" <= ch <= "Z"):
            return 0
        n = n * 26 + (ord(ch) - 64)
    return n


def _row_has_content(row: list[Any] | tuple[Any, ...]) -> bool:
    for cell in row:
        if cell is None:
            continue
        if isinstance(cell, str) and not cell.strip():
            continue
        return True
    return False


def _trim_trailing_empty_cells(row: list[Any]) -> list[Any]:
    end = len(row)
    while end > 0:
        cell = row[end - 1]
        if cell is None:
            end -= 1
            continue
        if isinstance(cell, str) and not cell.strip():
            end -= 1
            continue
        break
    return row[:end] if end < len(row) else row


def inspect_sparse_xlsx_padding(payload: bytes) -> SparsePadInfo | None:
    """Return pad info when any worksheet used-range is massively empty-padded."""
    if not payload or payload[:2] != b"PK":
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as zf:
            for info in zf.infolist():
                name = str(info.filename or "").replace("\\", "/")
                if not _SHEET_XML_RE.match(name):
                    continue
                try:
                    with zf.open(info, "r") as fh:
                        head = fh.read(8_192)
                except Exception:
                    continue
                match = _DIMENSION_RE.search(head)
                if not match:
                    if int(info.file_size or 0) < _SPARSE_SHEET_XML_BYTES:
                        continue
                    return SparsePadInfo(
                        sheet_path=name,
                        dimension="unknown",
                        declared_rows=_SPARSE_DIM_ROW_THRESHOLD + 1,
                        declared_cols=0,
                        sheet_xml_bytes=int(info.file_size or 0),
                    )
                start_col, start_row, end_col, end_row = match.groups()
                declared_rows = int(end_row)
                declared_cols = max(
                    0,
                    _col_letters_to_index(end_col.decode())
                    - _col_letters_to_index(start_col.decode())
                    + 1,
                )
                sheet_xml_bytes = int(info.file_size or 0)
                if (
                    declared_rows >= _SPARSE_DIM_ROW_THRESHOLD
                    and sheet_xml_bytes >= _SPARSE_SHEET_XML_BYTES
                ):
                    return SparsePadInfo(
                        sheet_path=name,
                        dimension=(
                            f"{start_col.decode()}{start_row.decode()}:"
                            f"{end_col.decode()}{end_row.decode()}"
                        ),
                        declared_rows=declared_rows,
                        declared_cols=declared_cols,
                        sheet_xml_bytes=sheet_xml_bytes,
                    )
    except zipfile.BadZipFile:
        return None
    except Exception:
        logger.debug("sparse xlsx inspect failed", exc_info=True)
        return None
    return None


def iter_sheet_content_rows(
    worksheet: Any,
    *,
    max_rows: int = _STREAM_ROW_CAP,
    empty_streak: int = _TRAILING_EMPTY_STREAK,
) -> list[list[Any]]:
    """Stream worksheet values and stop after trailing empty padding."""
    matrix: list[list[Any]] = []
    last_content_idx = -1
    for row in worksheet.iter_rows(values_only=True):
        vals = list(row)
        matrix.append(vals)
        if _row_has_content(vals):
            last_content_idx = len(matrix) - 1
        elif last_content_idx >= 0 and (len(matrix) - 1 - last_content_idx) >= empty_streak:
            break
        if len(matrix) >= max_rows:
            break
    if last_content_idx < 0:
        return []
    trimmed = matrix[: last_content_idx + 1]
    max_col = 0
    for row in trimmed:
        for idx, cell in enumerate(row, 1):
            if cell is None:
                continue
            if isinstance(cell, str) and not cell.strip():
                continue
            max_col = max(max_col, idx)
    if max_col <= 0:
        return trimmed
    return [_trim_trailing_empty_cells(row[:max_col]) for row in trimmed]


def slim_sparse_xlsx_payload(payload: bytes) -> bytes:
    """Rebuild an .xlsx containing only non-empty content rows/cols (values).

    Styles, drawings, and printer settings are dropped on purpose — parsers need
    cell values. Embedded-image registration still uses the original upload bytes.
    """
    from openpyxl import Workbook, load_workbook

    src = load_workbook(io.BytesIO(payload), data_only=True, read_only=True)
    out = Workbook()
    default = out.active
    out.remove(default)
    try:
        for src_ws in src.worksheets:
            matrix = iter_sheet_content_rows(src_ws)
            dst = out.create_sheet(title=(src_ws.title or "Sheet")[:31])
            for r_idx, row in enumerate(matrix, 1):
                for c_idx, value in enumerate(row, 1):
                    if value is None:
                        continue
                    if isinstance(value, str) and not value.strip():
                        continue
                    dst.cell(row=r_idx, column=c_idx, value=value)
    finally:
        src.close()

    buf = io.BytesIO()
    out.save(buf)
    return buf.getvalue()


def maybe_slim_sparse_xlsx(payload: bytes) -> tuple[bytes, SparsePadInfo | None]:
    """If payload is sparse-padded, return content-only bytes + info; else original."""
    info = inspect_sparse_xlsx_padding(payload)
    if info is None:
        return payload, None
    try:
        slim = slim_sparse_xlsx_payload(payload)
        if not slim or len(slim) >= len(payload):
            logger.info(
                "sparse xlsx slim skipped (no shrink): dim=%s xml_mb=%.1f",
                info.dimension,
                info.sheet_xml_bytes / (1024 * 1024),
            )
            return payload, info
        logger.info(
            "slimmed sparse xlsx: dim=%s xml_mb=%.1f %s→%s bytes",
            info.dimension,
            info.sheet_xml_bytes / (1024 * 1024),
            len(payload),
            len(slim),
        )
        return slim, info
    except Exception:
        logger.warning("sparse xlsx slim failed; continuing with early-stop read", exc_info=True)
        return payload, info
