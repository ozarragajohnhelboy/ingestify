"""Tests for external JSON export ingest."""
from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path

import pytest

from app.gcs_events.json_export.mapper import build_header_copy, build_job_and_object_copies
from app.gcs_events.json_export.models import parse_export_document_bytes, primary_location_id

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SAMPLE_JSON = FIXTURES / "sample_external_export.json"


def test_parse_sample_external_export_fixture() -> None:
    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    assert document.transaction.transaction_id
    assert len(document.trajectories) == 139


def test_primary_location_id_splits_commas() -> None:
    assert primary_location_id("077,078,079") == "077"


def test_mapper_builds_job_and_object_rows() -> None:
    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    trans_id = uuid.UUID(document.transaction.transaction_id)
    parents, children = build_job_and_object_copies(
        document,
        trans_id=trans_id,
        loc_id=None,
        created_by="test",
    )
    assert len(parents) == len(document.trajectories)
    assert len(children) == len(document.trajectories)
    assert children[0].entry_name == "W"
    assert children[0].exit_name == "E"
    assert children[0].movement == "ET"
    assert children[0].types == "FHWA3"
    assert parents[0].interval_start is not None


def test_header_copy_uses_external_source() -> None:
    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    header = build_header_copy(
        document,
        trans_id=uuid.UUID(document.transaction.transaction_id),
        proj_id=None,
        object_name="moved-from-storage/test/test/exports/sample.json",
        created_by="test",
        content_sha256="abc",
    )
    assert header.source == "external_json_export"
    assert header.payload is not None
    assert header.payload["trajectory_count"] == 139


def test_try_build_json_event_from_notification() -> None:
    from app.gcs_events.json_export.handler import try_build_json_event_from_notification_bytes

    body = json.dumps(
        {
            "name": "moved-from-storage/26-040010/001/exports/export.json",
            "bucket": "ndsdata-video-auto-processing",
        }
    ).encode("utf-8")
    event = try_build_json_event_from_notification_bytes(body)
    assert event is not None
    assert event.object_name.endswith(".json")


def test_try_build_json_event_ignores_trj() -> None:
    from app.gcs_events.json_export.handler import try_build_json_event_from_notification_bytes

    body = json.dumps(
        {
            "name": "moved-from-storage/26-040010/001/trajectories/foo.trj",
            "bucket": "bkt",
        }
    ).encode("utf-8")
    assert try_build_json_event_from_notification_bytes(body) is None


def test_looks_like_inline_json_export_payload() -> None:
    from app.gcs_events.json_export.models import looks_like_inline_json_export_payload

    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    assert looks_like_inline_json_export_payload(document.model_dump()) is True
    assert looks_like_inline_json_export_payload({"transaction": {}, "trajectories": []}) is False
    assert looks_like_inline_json_export_payload({"name": "x.json", "bucket": "b"}) is False


def test_try_parse_inline_json_export_payload() -> None:
    from app.gcs_events.json_export.models import try_parse_inline_json_export_payload

    export_bytes = SAMPLE_JSON.read_bytes()
    payload = try_parse_inline_json_export_payload(export_bytes)
    assert payload is not None
    assert payload["transaction"]["transaction_id"]
    assert try_parse_inline_json_export_payload(b'{"name":"a.json","bucket":"b"}') is None


async def _ingest_inline_json_export(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from app.gcs_events.json_export import handler as json_handler

    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    captured: dict[str, object] = {}

    async def _fake_ingest(doc, *, runtime, object_name, created_by=None, content_hash=None):
        captured["object_name"] = object_name
        captured["transaction_id"] = doc.transaction.transaction_id
        from app.gcs_events.json_export.models import JsonIngestResult

        return JsonIngestResult(
            object_name=object_name,
            transaction_id=doc.transaction.transaction_id,
            ingested=True,
            trans_id="new-trans-id",
            job_rows=1,
            object_rows=1,
        )

    monkeypatch.setattr(json_handler, "get_settings", lambda: SimpleNamespace(
        gcs_pubsub_direct_json_enabled=True,
        gcs_pubsub_direct_json_max_mb=7,
    ))
    monkeypatch.setattr(json_handler, "ingest_json_export_document", _fake_ingest)

    result = await json_handler.ingest_inline_json_export_from_pubsub_bytes(
        SAMPLE_JSON.read_bytes(),
        runtime=SimpleNamespace(pubsub=object()),
    )

    assert result is not None
    assert result.ingested is True
    assert captured["transaction_id"] == document.transaction.transaction_id
    assert str(captured["object_name"]).endswith(".json") or str(captured["object_name"]).startswith("pubsub/inline/")


def test_ingest_inline_json_export(monkeypatch: pytest.MonkeyPatch) -> None:
    asyncio.run(_ingest_inline_json_export(monkeypatch))


async def _ingest_inline_json_export_rejects_oversized(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from app.gcs_events.json_export import handler as json_handler

    monkeypatch.setattr(json_handler, "get_settings", lambda: SimpleNamespace(
        gcs_pubsub_direct_json_enabled=True,
        gcs_pubsub_direct_json_max_mb=7,
    ))
    monkeypatch.setattr(json_handler, "_direct_json_max_bytes", lambda: 100)

    result = await json_handler.ingest_inline_json_export_from_pubsub_bytes(
        SAMPLE_JSON.read_bytes(),
        runtime=SimpleNamespace(pubsub=object()),
    )

    assert result is not None
    assert result.ingested is False
    assert result.skipped is True
    assert "exceeds max size" in (result.skipped_reason or "")


def test_ingest_inline_json_export_rejects_oversized(monkeypatch: pytest.MonkeyPatch) -> None:
    asyncio.run(_ingest_inline_json_export_rejects_oversized(monkeypatch))


async def _process_message_prefers_inline_over_gcs(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from app.gcs_events import message_processor
    from app.gcs_events.json_export.models import JsonIngestResult

    inline_called = {"value": False}

    async def _inline(*args, **kwargs):
        inline_called["value"] = True
        return JsonIngestResult(
            object_name="pubsub/inline/test.json",
            transaction_id="tid",
            ingested=True,
            trans_id="inline-id",
        )

    monkeypatch.setattr(message_processor, "ingest_inline_json_export_from_pubsub_bytes", _inline)
    monkeypatch.setattr(
        message_processor,
        "try_build_json_event_from_notification_bytes",
        lambda data: (_ for _ in ()).throw(AssertionError("GCS path should not run")),
    )

    ok, detail = await message_processor.process_gcs_notification_bytes(
        SAMPLE_JSON.read_bytes(),
        runtime=SimpleNamespace(pubsub=object()),
        trj_created_by="test",
    )

    assert inline_called["value"] is True
    assert ok is True
    assert detail == "json_inline_ingested:inline-id"


def test_process_message_prefers_inline_over_gcs(monkeypatch: pytest.MonkeyPatch) -> None:
    asyncio.run(_process_message_prefers_inline_over_gcs(monkeypatch))


async def _ingest_append_mode_ignores_idempotency(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from app.gcs_events.json_export import handler as json_handler

    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    existing_trans_id = uuid.UUID(document.transaction.transaction_id)

    class _Session:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, *args, **kwargs):
            return SimpleNamespace(scalar=lambda: True)

        def commit(self):
            return None

        def rollback(self):
            return None

        def close(self):
            return None

    monkeypatch.setattr(
        json_handler,
        "get_settings",
        lambda: SimpleNamespace(
            gcs_pubsub_json_idempotency=False,
            gcs_pubsub_chunk_enabled=False,
        ),
    )
    monkeypatch.setattr(json_handler, "get_session_factory", lambda: (lambda: _Session()))
    monkeypatch.setattr(json_handler.job_trans_store, "ensure_project", lambda *a, **k: None)
    monkeypatch.setattr(json_handler.job_trans_store, "ensure_trj_loc_id", lambda *a, **k: None)
    monkeypatch.setattr(
        json_handler,
        "publish_json_export_batch",
        lambda *a, **k: {"job_rows": 1, "object_rows": 1},
    )

    result = await json_handler.ingest_json_export_document(
        document,
        runtime=SimpleNamespace(pubsub=object()),
        object_name="moved-from-storage/test/test/exports/sample.json",
    )

    assert result.ingested is True
    assert result.trans_id != str(existing_trans_id)


def test_ingest_append_mode_ignores_idempotency(monkeypatch: pytest.MonkeyPatch) -> None:
    asyncio.run(_ingest_append_mode_ignores_idempotency(monkeypatch))
