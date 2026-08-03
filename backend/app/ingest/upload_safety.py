"""Guards for untrusted user uploads — corrupt archives, oversize tables, safe errors."""

from __future__ import annotations

import io
import logging
import zipfile

logger = logging.getLogger(__name__)

_MAX_ARCHIVE_ENTRIES = 500
_MAX_ARCHIVE_DECLARED_BYTES = 200 * 1024 * 1024
_MAX_TABULAR_ROWS = 50_000
_MAX_TEXT_LINES = 100_000


def safe_upload_error(exc: BaseException) -> str:
    """Return a short user-facing message; never expose tracebacks."""
    if isinstance(exc, ValueError):
        text = str(exc).strip()
        if text:
            return text[:500]
    return "Could not read or parse this file."


def validate_zip_archive(payload: bytes, *, label: str = "archive") -> None:
    """Reject zip bombs and corrupt PK archives before full decompression."""
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as zf:
            entries = zf.infolist()
            if len(entries) > _MAX_ARCHIVE_ENTRIES:
                raise ValueError(f"{label} contains too many archive entries.")
            declared = sum(max(0, int(info.file_size)) for info in entries)
            if declared > _MAX_ARCHIVE_DECLARED_BYTES:
                raise ValueError(f"{label} archive is too large.")
    except zipfile.BadZipFile as exc:
        raise ValueError(f"Invalid or corrupt {label}.") from exc


def cap_matrix_rows(matrix: list[list]) -> list[list]:
    if len(matrix) <= _MAX_TABULAR_ROWS:
        return matrix
    return matrix[:_MAX_TABULAR_ROWS]


def cap_text_lines(lines: list[str]) -> list[str]:
    if len(lines) <= _MAX_TEXT_LINES:
        return lines
    return lines[:_MAX_TEXT_LINES]
