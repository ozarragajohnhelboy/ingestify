from __future__ import annotations

import uuid
from unittest.mock import MagicMock

import pytest

from app.models.db import DelivAsset, DelivSupplemental
from app.services import deliverable_store


def _db_with_no_duplicate() -> MagicMock:
    db = MagicMock()
    db.scalars.return_value.first.return_value = None
    return db


def test_deliv_asset_table_was_renamed() -> None:
    assert DelivAsset.__tablename__ == "dim_deliv_assets"
    # Back-compat alias so older imports keep working after the rename.
    assert DelivSupplemental is DelivAsset


def test_deliv_asset_has_no_persisted_file_size_column() -> None:
    columns = {col.name for col in DelivAsset.__table__.columns}
    assert "file_size_bytes" not in columns
    assert "file_data" in columns
    assert "proj_id" in columns
    # trans_id must be optional so standalone (no primary file) uploads can be saved.
    trans_id_col = DelivAsset.__table__.columns["trans_id"]
    assert trans_id_col.nullable is True


def test_deliv_asset_file_size_bytes_is_computed_from_bytes() -> None:
    asset = DelivAsset(file_name="photo.jpg", file_data=b"12345")
    assert asset.file_size_bytes == 5
    empty = DelivAsset(file_name="photo.jpg")
    assert empty.file_size_bytes is None


def test_register_supplemental_file_standalone_image_links_to_project(monkeypatch) -> None:
    """A lone image (no primary file in the batch, no parent_trans_id) must still save,
    linked to the resolved project id."""
    proj_id = uuid.uuid4()
    monkeypatch.setattr(deliverable_store, "ensure_deliv_proj_id", lambda *_a, **_k: proj_id)

    db = _db_with_no_duplicate()
    result = deliverable_store.register_supplemental_file(
        db,
        parent_trans_id=None,
        project_code="26-123123",
        filename="site_photo.jpg",
        payload=b"fake-image-bytes",
        created_by="tester",
    )

    assert result["ok"] is True
    assert result["file_role"] == "supplemental"
    assert result["project_id"] == str(proj_id)
    assert result["ingest_id"] is None
    db.add.assert_called_once()
    added_row = db.add.call_args[0][0]
    assert added_row.proj_id == proj_id
    assert added_row.trans_id is None
    assert added_row.file_data == b"fake-image-bytes"


def test_register_supplemental_file_fails_when_no_project_or_parent(monkeypatch) -> None:
    monkeypatch.setattr(deliverable_store, "ensure_deliv_proj_id", lambda *_a, **_k: None)

    db = _db_with_no_duplicate()
    result = deliverable_store.register_supplemental_file(
        db,
        parent_trans_id=None,
        project_code=None,
        filename="mystery.png",
        payload=b"bytes",
        created_by=None,
    )

    assert result["ok"] is False
    assert "project" in result["error"].lower()
    db.add.assert_not_called()


def test_register_supplemental_file_invalid_parent_trans_id() -> None:
    db = MagicMock()
    result = deliverable_store.register_supplemental_file(
        db,
        parent_trans_id="not-a-uuid",
        filename="drawing.pdf",
        payload=b"bytes",
        created_by=None,
    )
    assert result["ok"] is False
    assert "parent_trans_id" in result["error"]


def test_get_deliverable_asset_rejects_bad_uuid() -> None:
    db = MagicMock()
    with pytest.raises(Exception):
        deliverable_store.get_deliverable_asset(db, "not-a-uuid")


def test_get_deliverable_asset_missing_raises_404() -> None:
    db = MagicMock()
    db.get.return_value = None
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc_info:
        deliverable_store.get_deliverable_asset(db, str(uuid.uuid4()))
    assert exc_info.value.status_code == 404
