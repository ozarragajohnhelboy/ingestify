"""Tests for upload safety guards."""

from __future__ import annotations

import io
import zipfile
from unittest.mock import patch

import pytest

from app.ingest.readers import ReaderRegistry
from app.ingest.upload_safety import (
    _MAX_TABULAR_ROWS,
    _MAX_TEXT_LINES,
    cap_matrix_rows,
    cap_text_lines,
    is_infrastructure_error,
    is_infrastructure_error_message,
    safe_upload_error,
    validate_zip_archive,
)


def test_safe_upload_error_masks_generic_exceptions() -> None:
    assert safe_upload_error(RuntimeError("secret internals")) == "Could not read or parse this file."
    assert safe_upload_error(ValueError("No parser matched")) == "No parser matched"


def test_safe_upload_error_surfaces_infrastructure_failures() -> None:
    err = RuntimeError('connection to server failed: FATAL: database "postgres" does not exist')
    message = safe_upload_error(err)
    assert message == "Database or storage is unavailable. Check the connection and try again."
    assert is_infrastructure_error(err)
    assert is_infrastructure_error_message(message)


def test_is_infrastructure_error_message_strict() -> None:
    assert not is_infrastructure_error_message("Could not read or parse this file.")
    assert not is_infrastructure_error_message(None)
    assert is_infrastructure_error_message(
        "Database or storage is unavailable. Check the connection and try again."
    )


def test_safe_upload_error_walks_exception_cause() -> None:
    root = ConnectionError("connection refused")
    wrapped = RuntimeError("loader failed")
    wrapped.__cause__ = root
    assert is_infrastructure_error(wrapped)
    assert safe_upload_error(wrapped) == (
        "Database or storage is unavailable. Check the connection and try again."
    )


def test_validate_zip_archive_rejects_too_many_entries() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for i in range(600):
            zf.writestr(f"file{i}.txt", b"x")
    with pytest.raises(ValueError, match="too many"):
        validate_zip_archive(buf.getvalue(), label="ZIP upload")


def test_validate_zip_archive_rejects_corrupt_and_oversize() -> None:
    with pytest.raises(ValueError, match="Invalid or corrupt"):
        validate_zip_archive(b"not-a-zip", label="ZIP upload")

    class _HugeInfo:
        file_size = 500 * 1024 * 1024

    class _HugeZip:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def infolist(self):
            return [_HugeInfo()]

    with patch("app.ingest.upload_safety.zipfile.ZipFile", return_value=_HugeZip()):
        with pytest.raises(ValueError, match="too large"):
            validate_zip_archive(b"PK", label="ZIP upload")

    ok = io.BytesIO()
    with zipfile.ZipFile(ok, "w") as zf:
        zf.writestr("ok.txt", b"hello")
    validate_zip_archive(ok.getvalue(), label="ZIP upload")


def test_is_infrastructure_error_covers_os_and_empty() -> None:
    assert is_infrastructure_error(None) is False
    assert is_infrastructure_error(TimeoutError("timeout expired")) is True
    assert is_infrastructure_error(OSError("broken pipe")) is True
    assert is_infrastructure_error(RuntimeError("unrelated parse failure")) is False
    assert safe_upload_error(ValueError("   ")) == "Could not read or parse this file."


def test_is_infrastructure_error_covers_sqlalchemy_types() -> None:
    from sqlalchemy.exc import DBAPIError, InterfaceError, OperationalError

    class _Orig(Exception):
        pass

    assert is_infrastructure_error(OperationalError("stmt", {}, _Orig())) is True
    assert is_infrastructure_error(InterfaceError("stmt", {}, _Orig())) is True

    invalidated = DBAPIError("stmt", {}, _Orig())
    invalidated.connection_invalidated = True
    assert is_infrastructure_error(invalidated) is True

    healthy = DBAPIError("stmt", {}, _Orig())
    healthy.connection_invalidated = False
    assert is_infrastructure_error(healthy) is False


def test_is_infrastructure_error_without_sqlalchemy_import(monkeypatch) -> None:
    import builtins

    real_import = builtins.__import__

    def _import(name, *args, **kwargs):
        if name == "sqlalchemy.exc":
            raise ImportError("no sqlalchemy")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _import)
    assert is_infrastructure_error(ConnectionError("connection refused")) is True
    assert is_infrastructure_error(RuntimeError("parse failure")) is False


def test_cap_matrix_and_text_lines() -> None:
    small = [[1], [2]]
    assert cap_matrix_rows(small) is small
    assert len(cap_matrix_rows([[i] for i in range(_MAX_TABULAR_ROWS + 5)])) == _MAX_TABULAR_ROWS
    lines = ["a", "b"]
    assert cap_text_lines(lines) is lines
    assert len(cap_text_lines(["x"] * (_MAX_TEXT_LINES + 3))) == _MAX_TEXT_LINES


def test_reader_registry_handles_garbage_bytes() -> None:
    registry = ReaderRegistry()
    with pytest.raises(ValueError, match="(Could not read or parse|Invalid or corrupt)"):
        registry.read("bad.xlsx", b"not a real workbook")
