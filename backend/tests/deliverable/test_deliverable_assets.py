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
    assert DelivAsset.__tablename__ == "tbl_deliv_assets"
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
    assert result["file_role"] == "asset"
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


def test_register_supplemental_file_falls_back_to_project_when_parent_missing(monkeypatch) -> None:
    proj_id = uuid.uuid4()
    monkeypatch.setattr(deliverable_store, "ensure_deliv_proj_id", lambda *_a, **_k: proj_id)

    db = _db_with_no_duplicate()
    db.get.return_value = None
    result = deliverable_store.register_supplemental_file(
        db,
        parent_trans_id=str(uuid.uuid4()),
        project_code="26-470021",
        filename="report__Day_1__embedded_1.jpg",
        payload=b"png-bytes",
        created_by="tester",
    )

    assert result["ok"] is True
    assert result["project_id"] == str(proj_id)
    assert result["ingest_id"] is None
    db.add.assert_called_once()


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


def test_register_supplemental_file_allows_duplicate_reingest(monkeypatch) -> None:
    proj_id = uuid.uuid4()
    monkeypatch.setattr(deliverable_store, "ensure_deliv_proj_id", lambda *_a, **_k: proj_id)

    db = MagicMock()
    db.scalars.return_value.first.return_value = MagicMock(asset_id=uuid.uuid4())

    result = deliverable_store.register_supplemental_file(
        db,
        parent_trans_id=None,
        project_code="26-123123",
        filename="site_photo.jpg",
        payload=b"fake-image-bytes",
        created_by="tester",
        allow_duplicate_reingest=True,
    )

    assert result["ok"] is True
    db.add.assert_called_once()


def test_register_workbook_embedded_images_links_assets_to_parent(monkeypatch) -> None:
    from app.ingest.workbook_images import EmbeddedWorkbookImage

    parent_id = uuid.uuid4()
    proj_id = uuid.uuid4()
    parent = MagicMock()
    parent.source = deliverable_store.DELIVERABLE_SOURCE
    parent.proj_id = proj_id

    db = MagicMock()
    db.get.return_value = parent
    db.scalars.return_value.first.return_value = None

    image = EmbeddedWorkbookImage(
        sheet_name="Day 1",
        index=1,
        filename="report__Day_1__embedded_1.png",
        payload=b"png-bytes",
        content_type="image/png",
        extension=".png",
    )
    monkeypatch.setattr(
        deliverable_store,
        "extract_workbook_embedded_images",
        lambda *_a, **_k: [image],
    )
    monkeypatch.setattr(deliverable_store, "is_workbook_image_candidate", lambda *_a, **_k: True)

    results = deliverable_store.register_workbook_embedded_images(
        db,
        parent_trans_id=parent_id,
        project_code="26-470016",
        source_filename="report.xlsx",
        workbook_payload=b"workbook",
        created_by="tester",
    )

    assert len(results) == 1
    assert results[0]["ok"] is True
    assert results[0]["embedded"] is True
    assert results[0]["source_sheet"] == "Day 1"
    db.add.assert_called_once()
    added_row = db.add.call_args[0][0]
    assert added_row.trans_id == parent_id
    assert added_row.proj_id == proj_id
    assert added_row.payload["role"] == "embedded"
    assert added_row.payload["source_sheet"] == "Day 1"


def test_plot_deliverable_saves_embedded_images_before_parse(monkeypatch) -> None:
    from app.ingest.pipeline import IngestResult

    proj_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    ingest_id = uuid.uuid4()
    call_order: list[str] = []

    monkeypatch.setattr(
        deliverable_store,
        "ensure_deliv_proj_id",
        lambda *_a, **_k: proj_id,
    )
    monkeypatch.setattr(
        deliverable_store,
        "ensure_deliv_loc_id",
        lambda *_a, **_k: loc_id,
    )

    def fake_persist(*_args, **_kwargs):
        call_order.append("embedded")
        return (
            [
                {
                    "ok": True,
                    "supplemental_id": str(uuid.uuid4()),
                    "embedded": True,
                    "source_sheet": "Day 1",
                }
            ],
            [],
        )

    class FakePipeline:
        def run(self, *_args, **_kwargs):
            call_order.append("parse")
            return IngestResult(
                ok=True,
                filename="report.xlsx",
                size_bytes=12,
                file_hash="abc",
                ingest_id=str(ingest_id),
                etl_status="loaded",
            )

    monkeypatch.setattr(deliverable_store, "persist_workbook_embedded_images_before_parse", fake_persist)
    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())

    db = MagicMock()
    db.scalars.return_value.first.return_value = None
    db.get.return_value = MagicMock()

    rows = deliverable_store.plot_deliverable_files(
        db,
        project_code="26-470016",
        location_index="001",
        files=[("report.xlsx", b"PK\x03\x04workbook")],
        created_by="tester",
        request_id="req-embedded-first",
    )

    assert call_order == ["embedded", "parse"]
    assert rows[0]["ok"] is True
    assert rows[0]["embedded_asset_count"] == 1


def test_plot_deliverable_skips_embedded_images_for_asset_uploads(monkeypatch) -> None:
    call_order: list[str] = []

    def fake_persist(*_args, **_kwargs):
        call_order.append("embedded")
        return [], []

    monkeypatch.setattr(deliverable_store, "persist_workbook_embedded_images_before_parse", fake_persist)
    monkeypatch.setattr(
        deliverable_store,
        "ensure_deliv_proj_id",
        lambda *_a, **_k: uuid.uuid4(),
    )

    db = MagicMock()
    db.scalars.return_value.first.return_value = None

    rows = deliverable_store.plot_deliverable_files(
        db,
        project_code="26-470016",
        files=[("site_photo.jpg", b"fake-image-bytes")],
        created_by="tester",
        request_id="req-asset-only",
        fallback_as_supporting_file=False,
    )

    assert call_order == []
    assert rows[0]["ok"] is True
    assert rows[0]["file_role"] == "asset"


def test_plot_deliverable_rejects_store_as_asset_primary_when_fallback_disabled(monkeypatch) -> None:
    from fastapi import HTTPException

    monkeypatch.setattr(
        deliverable_store,
        "ensure_deliv_proj_id",
        lambda *_a, **_k: uuid.uuid4(),
    )
    db = MagicMock()
    db.scalars.return_value.first.return_value = None

    with pytest.raises(HTTPException) as exc_info:
        deliverable_store.plot_deliverable_files(
            db,
            project_code="26-470016",
            files=[("unknown.xlsx", b"PK\x03\x04")],
            created_by="tester",
            request_id="req-fallback-off",
            fallback_as_supporting_file=False,
            file_overrides=[{"store_as_asset": True, "file_role": "asset"}],
        )

    assert "not recognized" in str(exc_info.value.detail).lower()
