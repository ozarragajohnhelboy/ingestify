"""Tests for upload safety guards."""

from __future__ import annotations

import io
import zipfile

import pytest

from app.ingest.readers import ReaderRegistry
from app.ingest.upload_safety import safe_upload_error, validate_zip_archive


def test_safe_upload_error_masks_generic_exceptions() -> None:
    assert safe_upload_error(RuntimeError("secret internals")) == "Could not read or parse this file."
    assert safe_upload_error(ValueError("No parser matched")) == "No parser matched"


def test_validate_zip_archive_rejects_too_many_entries() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for i in range(600):
            zf.writestr(f"file{i}.txt", b"x")
    with pytest.raises(ValueError, match="too many"):
        validate_zip_archive(buf.getvalue(), label="ZIP upload")


def test_reader_registry_handles_garbage_bytes() -> None:
    registry = ReaderRegistry()
    with pytest.raises(ValueError, match="(Could not read or parse|Invalid or corrupt)"):
        registry.read("bad.xlsx", b"not a real workbook")
