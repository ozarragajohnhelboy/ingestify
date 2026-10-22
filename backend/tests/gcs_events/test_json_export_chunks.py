"""Tests for multi-message JSON export chunk ingest."""
from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace

import pytest

from app.gcs_events.json_export.models import (
    ExternalChunk,
    ExternalExportDocument,
    ExternalTransaction,
    ExternalTrajectory,
    is_multi_chunk_export,
    resolve_message_chunk_index,
    resolve_total_chunks,
)
from app.gcs_events.json_export import handler as json_handler


def _chunk_document(
    *,
    chunk_index: int,
    total_chunks: int = 3,
    trajectory_count: int = 2,
    transaction_id: str | None = None,
) -> ExternalExportDocument:
    tx_id = transaction_id or str(uuid.uuid4())
    trajectories = [
        ExternalTrajectory(
            transaction_id=tx_id,
            trajectory_id=f"{chunk_index}-{index}",
            class_code="FHWA2",
            entry_code="W",
            exit_code="E",
            chunk_index=chunk_index,
        )
        for index in range(trajectory_count)
    ]
    return ExternalExportDocument(
        transaction=ExternalTransaction(
            transaction_id=tx_id,
            location_id="001",
            project_id="load-test",
            chunk_index=chunk_index,
            total_chunks=total_chunks,
        ),
        chunks=[
            ExternalChunk(
                transaction_id=tx_id,
                chunk_index=chunk_index,
                object_count=trajectory_count,
            )
        ],
        trajectories=trajectories,
    )


def test_is_multi_chunk_export_detects_chunked_payload() -> None:
    document = _chunk_document(chunk_index=0)
    assert is_multi_chunk_export(document) is True
    assert resolve_total_chunks(document) == 3
    assert resolve_message_chunk_index(document) == 0


def test_is_multi_chunk_export_false_for_single_file() -> None:
    document = ExternalExportDocument(
        transaction=ExternalTransaction(
            transaction_id=str(uuid.uuid4()),
            location_id="001",
            project_id="load-test",
            chunk_count=1,
        ),
        trajectories=[
            ExternalTrajectory(
                transaction_id="x",
                trajectory_id="t1",
                chunk_index=0,
            )
        ],
    )
    assert is_multi_chunk_export(document) is False


def test_validate_chunk_document_rejects_mismatched_trajectory_chunk() -> None:
    document = _chunk_document(chunk_index=0)
    document.trajectories[0].chunk_index = 9
    assert json_handler._validate_chunk_document(document) is not None


def test_validate_chunk_document_allows_omitted_trajectory_chunk_index() -> None:
    document = _chunk_document(chunk_index=1)
    for trajectory in document.trajectories:
        trajectory.chunk_index = None
    assert json_handler._validate_chunk_document(document) is None


def test_parse_publisher_chunk_without_trajectory_chunk_index() -> None:
    from app.gcs_events.json_export.models import parse_export_document_dict

    tx_id = str(uuid.uuid4())
    document = parse_export_document_dict(
        {
            "transaction": {
                "transaction_id": tx_id,
                "project_id": "26-530023",
                "location_id": "001",
                "chunk_index": 2,
                "total_chunks": 3,
            },
            "trajectories": [
                {
                    "transaction_id": tx_id,
                    "trajectory_id": "traj-1",
                    "class_code": "FHWA5",
                    "entry_code": "W",
                    "exit_code": "E",
                }
            ],
        }
    )
    assert document.trajectories[0].chunk_index is None
    assert resolve_message_chunk_index(document) == 2
    assert json_handler._validate_chunk_document(document) is None


@pytest.mark.parametrize("start,expected", [(1, 1), (101, 101)])
def test_mapper_trajectory_index_start(start: int, expected: int) -> None:
    from app.gcs_events.json_export.mapper import build_job_and_object_copies

    document = _chunk_document(chunk_index=1, trajectory_count=1)
    parents, _children = build_job_and_object_copies(
        document,
        trans_id=uuid.uuid4(),
        loc_id=None,
        created_by="test",
        trajectory_index_start=start,
    )
    assert parents[0].trajectory_index == expected


def test_chunk_ingest_reuses_session_and_offsets_trajectory_index(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.gcs_events.json_export.chunk_session import ChunkSessionState

    document = _chunk_document(chunk_index=1, trajectory_count=2)
    trans_id = uuid.uuid4()
    session_state = ChunkSessionState(
        external_transaction_id=document.transaction.transaction_id,
        trans_id=trans_id,
        total_chunks=3,
        trajectories_received=10,
        chunks_received=1,
        header_created=True,
        status="open",
        proj_id=uuid.uuid4(),
        loc_id=uuid.uuid4(),
        project_code="load-test",
        location_index="001",
        object_name="pubsub/inline/test.json",
    )
    captured: dict[str, int] = {}

    class _Session:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def commit(self):
            return None

    monkeypatch.setattr(json_handler, "get_settings", lambda: SimpleNamespace(gcs_pubsub_chunk_enabled=True))
    monkeypatch.setattr(json_handler, "get_session_factory", lambda: (lambda: _Session()))
    monkeypatch.setattr(json_handler, "is_chunk_already_received", lambda *a, **k: False)
    monkeypatch.setattr(json_handler, "load_chunk_session", lambda *a, **k: session_state)
    monkeypatch.setattr(json_handler, "is_dim_job_trans_header_present", lambda *a, **k: True)
    monkeypatch.setattr(json_handler, "count_trajectories", lambda *a, **k: 10)
    monkeypatch.setattr(
        json_handler,
        "publish_json_export_rows",
        lambda *a, **k: {"job_rows": 2, "object_rows": 2},
    )

    def _record(session, *, trans_id, chunk_index, trajectories_ingested, total_chunks):
        captured["trajectories_ingested"] = trajectories_ingested
        captured["chunk_index"] = chunk_index
        return session_state

    monkeypatch.setattr(json_handler, "record_chunk_receipt", _record)

    def _build(document, *, trans_id, loc_id, created_by, trajectory_index_start=1):
        captured["trajectory_index_start"] = trajectory_index_start
        return ([SimpleNamespace()] * len(document.trajectories), [])

    monkeypatch.setattr(json_handler, "build_job_and_object_copies", _build)

    result = asyncio.run(
        json_handler.ingest_json_export_chunk_document(
            document,
            runtime=SimpleNamespace(pubsub=object()),
            object_name="pubsub/inline/test.json",
        )
    )

    assert result.ingested is True
    assert result.trans_id == str(trans_id)
    assert captured["trajectory_index_start"] == 11
    assert captured["trajectories_ingested"] == 2
    assert captured["chunk_index"] == 1


def test_chunk_ingest_skips_duplicate_chunk(monkeypatch: pytest.MonkeyPatch) -> None:
    document = _chunk_document(chunk_index=0)
    trans_id = uuid.uuid4()

    class _Session:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(json_handler, "get_session_factory", lambda: (lambda: _Session()))
    monkeypatch.setattr(json_handler, "is_chunk_already_received", lambda *a, **k: True)
    monkeypatch.setattr(
        json_handler,
        "load_chunk_session",
        lambda *a, **k: SimpleNamespace(trans_id=trans_id),
    )

    result = asyncio.run(
        json_handler.ingest_json_export_chunk_document(
            document,
            runtime=SimpleNamespace(pubsub=object()),
            object_name="pubsub/inline/test.json",
        )
    )

    assert result.skipped is True
    assert result.trans_id == str(trans_id)
