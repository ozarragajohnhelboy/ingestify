from __future__ import annotations

import asyncio
import sys
import uuid
from types import SimpleNamespace

sys.modules.setdefault("asyncpg", SimpleNamespace(Pool=object))

import app.trj.ingestify.jobs as trj_jobs


class _Blob:
    def __init__(self, name: str, size: int = 10) -> None:
        self.name = name
        self.size = size

    def download_as_bytes(self) -> bytes:
        return b"trj-bytes"


class _Session:
    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))

    def commit(self) -> None:
        pass

    def rollback(self) -> None:
        pass

    def close(self) -> None:
        pass


def test_trj_ingest_progress_reports_completed_file_percentages(monkeypatch) -> None:
    events: list[dict] = []
    blobs = [_Blob(f"root/file-{index}.trj") for index in range(3)]

    monkeypatch.setattr(
        trj_jobs,
        "get_settings",
        lambda: SimpleNamespace(gcs_bucket_name="bucket"),
    )
    monkeypatch.setattr(trj_jobs, "find_trj_blobs", lambda source_prefix: blobs)
    monkeypatch.setattr(
        trj_jobs,
        "_create_trj_ingest_run",
        lambda *args, **kwargs: uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
    )
    monkeypatch.setattr(
        trj_jobs,
        "_prepare_trj_base_dimension_context",
        lambda *args, **kwargs: {"project_code": "P1", "location_id": "1", "proj_id": None, "loc_id": None},
    )
    monkeypatch.setattr(trj_jobs, "_finalize_trj_ingest_run", lambda *args, **kwargs: None)
    monkeypatch.setattr(trj_jobs, "get_session_factory", lambda: _Session)
    monkeypatch.setattr(
        trj_jobs,
        "prepare_trj_dimension_context",
        lambda *args, **kwargs: {
            "project_code": "P1",
            "loc_id": None,
            "proj_id": None,
            "vehicle_type_ids": {},
        },
    )
    monkeypatch.setattr(
        trj_jobs,
        "build_trj_form_from_bytes_worker",
        lambda *args, **kwargs: SimpleNamespace(validation_status=True, validation_errors=[]),
    )
    monkeypatch.setattr(trj_jobs, "publish_trj_upload_form", lambda *args, **kwargs: {"job_rows": 1})
    monkeypatch.setattr(trj_jobs.ingest_config, "INGEST_CONCURRENCY", 1)

    result = asyncio.run(
        trj_jobs.ingest_trj_files_async(
            project_id="P1",
            location_id="1",
            source_prefix="root",
            runtime=SimpleNamespace(parse_pool=None, pubsub=object()),
            progress_callback=events.append,
        )
    )

    assert result["trj_file_count"] == 3
    stages = [event["stage"] for event in events]
    assert stages[0] == "preparing"
    assert stages[-1] == "completed"
    processing_percents = [
        event["percent"]
        for event in events
        if event["stage"] == "processing" and event["processed_files"] > 0
    ]
    assert processing_percents == [33.33, 66.67, 100]


def _patch_trj_ingest_success(monkeypatch, blobs: list[_Blob]) -> None:
    monkeypatch.setattr(
        trj_jobs,
        "get_settings",
        lambda: SimpleNamespace(gcs_bucket_name="bucket"),
    )
    monkeypatch.setattr(trj_jobs, "find_trj_blobs", lambda source_prefix: blobs)
    monkeypatch.setattr(
        trj_jobs,
        "_create_trj_ingest_run",
        lambda *args, **kwargs: uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
    )
    monkeypatch.setattr(
        trj_jobs,
        "_prepare_trj_base_dimension_context",
        lambda *args, **kwargs: {"project_code": "P1", "location_id": "1", "proj_id": None, "loc_id": None},
    )
    monkeypatch.setattr(trj_jobs, "_finalize_trj_ingest_run", lambda *args, **kwargs: None)
    monkeypatch.setattr(trj_jobs, "get_session_factory", lambda: _Session)
    monkeypatch.setattr(
        trj_jobs,
        "prepare_trj_dimension_context",
        lambda *args, **kwargs: {
            "project_code": "P1",
            "loc_id": None,
            "proj_id": None,
            "vehicle_type_ids": {},
        },
    )
    monkeypatch.setattr(
        trj_jobs,
        "build_trj_form_from_bytes_worker",
        lambda *args, **kwargs: SimpleNamespace(validation_status=True, validation_errors=[]),
    )
    monkeypatch.setattr(trj_jobs, "publish_trj_upload_form", lambda *args, **kwargs: {"job_rows": 1})
    monkeypatch.setattr(trj_jobs.ingest_config, "INGEST_CONCURRENCY", 1)
    monkeypatch.setattr(trj_jobs, "_resolve_trj_engine", lambda engine: None)


def test_trj_ingest_excludes_empty_and_named_invalid_files(monkeypatch) -> None:
    blobs = [
        _Blob("root/good-a.trj", size=10),
        _Blob("root/empty.trj", size=0),
        _Blob("root/corrupt.trj", size=8),
        _Blob("root/good-b.trj", size=10),
    ]
    _patch_trj_ingest_success(monkeypatch, blobs)

    result = asyncio.run(
        trj_jobs.ingest_trj_files_async(
            project_id="P1",
            location_id="1",
            source_prefix="root",
            skip_object_names=["root/corrupt.trj"],
            runtime=SimpleNamespace(parse_pool=None, pubsub=object()),
        )
    )

    assert result["trj_file_count"] == 2
    assert result["ingested_objects"] == ["root/good-a.trj", "root/good-b.trj"]
    assert result["skipped_file_count"] == 2
    assert result["total_detected_trj_file_count"] == 4
    assert "root/empty.trj: empty TRJ file" in result["skipped_objects"]
    assert "root/corrupt.trj: excluded as invalid TRJ file" in result["skipped_objects"]


def test_ingest_saves_each_folder_under_the_user_location_id(monkeypatch) -> None:
    published: list[dict] = []
    blobs = [
        _Blob("moved-from-storage/26-770145/004_trajectories/a.trj"),
        _Blob("moved-from-storage/26-770145/005 trajectories/b.trj"),
    ]
    loc_ids_by_zone = {0: "uuid-of-001", 1: "uuid-of-999"}
    _patch_trj_ingest_success(monkeypatch, blobs)
    monkeypatch.setattr(
        trj_jobs,
        "_prepare_trj_base_dimension_context",
        lambda *args, **kwargs: {
            "project_code": "P1",
            "location_id": "001",
            "proj_id": None,
            "loc_id": "uuid-of-001",
            "loc_ids_by_zone": loc_ids_by_zone,
        },
    )

    def _publish(*args, **kwargs):
        published.append(
            {
                "loc_id": kwargs.get("loc_id"),
                "loc_ids_by_zone": kwargs.get("loc_ids_by_zone"),
            }
        )
        return {"job_rows": 1}

    monkeypatch.setattr(trj_jobs, "publish_trj_upload_form", _publish)

    asyncio.run(
        trj_jobs.ingest_trj_files_async(
            project_id="P1",
            location_id="001",
            location_ids=["001", "999"],
            source_prefix="moved-from-storage/26-770145",
            runtime=SimpleNamespace(parse_pool=None, pubsub=object()),
        )
    )

    assert published[0]["loc_id"] == "uuid-of-001"
    assert published[0]["loc_ids_by_zone"] == {0: "uuid-of-001", 1: "uuid-of-001"}
    assert published[1]["loc_id"] == "uuid-of-999"
    assert published[1]["loc_ids_by_zone"] == {0: "uuid-of-999", 1: "uuid-of-999"}

