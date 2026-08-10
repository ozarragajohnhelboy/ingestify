"""Guards for untrusted user uploads — corrupt archives, oversize tables, safe errors."""

from __future__ import annotations

import io
import logging
import zipfile

logger = logging.getLogger(__name__)

_MAX_ARCHIVE_ENTRIES = 500
_MAX_ARCHIVE_DECLARED_BYTES = 400 * 1024 * 1024
_MAX_TABULAR_ROWS = 50_000
_MAX_TEXT_LINES = 100_000

_INFRA_USER_MESSAGE = (
    "Database or storage is unavailable. Check the connection and try again."
)


def is_infrastructure_error_message(message: str | None) -> bool:
    """True when a user-facing error string describes infrastructure, not parsing."""
    return str(message or "").strip() == _INFRA_USER_MESSAGE


def is_infrastructure_error(exc: BaseException | None) -> bool:
    """True for DB connectivity, timeout, and other non-parse infrastructure faults."""
    if exc is None:
        return False
    try:
        from sqlalchemy.exc import DBAPIError, InterfaceError, OperationalError
    except ImportError:
        OperationalError = ()  # type: ignore[misc, assignment]
        InterfaceError = ()  # type: ignore[misc, assignment]
        DBAPIError = ()  # type: ignore[misc, assignment]

    if isinstance(exc, (ConnectionError, TimeoutError, OSError)):
        return True
    if isinstance(exc, (OperationalError, InterfaceError)):
        return True
    if isinstance(exc, DBAPIError) and getattr(exc, "connection_invalidated", False):
        return True

    message = str(exc).lower()
    infra_tokens = (
        "connection refused",
        "could not connect",
        "connection timed out",
        "timeout expired",
        "server closed the connection",
        "database",
        "does not exist",
        "operationalerror",
        "psycopg2",
        "asyncpg",
        "broken pipe",
        "connection reset",
        "ssl connection",
        "too many connections",
    )
    if any(token in message for token in infra_tokens):
        return True

    cause = exc.__cause__ or exc.__context__
    if cause is not None and cause is not exc:
        return is_infrastructure_error(cause)
    return False


def safe_upload_error(exc: BaseException) -> str:
    """Return a short user-facing message; never expose tracebacks."""
    if isinstance(exc, ValueError):
        text = str(exc).strip()
        if text:
            return text[:500]
    if is_infrastructure_error(exc):
        return _INFRA_USER_MESSAGE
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
