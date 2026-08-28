from __future__ import annotations

from pathlib import Path

import asyncio
import uuid
from types import SimpleNamespace

import cbor2
import pytest

import app.trj.ingestify.jobs as trj_jobs
from app.trj.ingestify.trj_parser import (
    CORRUPT_TRJ_REASON,
    EMPTY_TRJ_REASON,
    build_trj_upload_form,
    inspect_trj_file_bytes,
    parse_trj_form_rows_from_bytes,
)

class _Session:
    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))

    def commit(self) -> None:
        pass

    def rollback(self) -> None:
        pass

    def close(self) -> None:
        pass


def _valid_trj_bytes() -> bytes:
    return cbor2.dumps(
        {
            "header": "Traffic Analyzer Trajectory File",
            "version": "0.2.0",
            "zones": [{"name": "0", "trajectories": []}],
        }
    )


def _full_corrupt_bytes() -> bytes:
    return b"\x00\x00\x00\x00\x00\x00\x00\xaa" + b"x TraQ$ic Analyzer Trajectory File"


def _mild_corrupt_bytes() -> bytes:
    raw = _valid_trj_bytes()
    return raw[: max(24, len(raw) // 3)]


def test_inspect_flags_empty_full_and_mild_corrupt_trj_bytes() -> None:
    assert inspect_trj_file_bytes(b"") == EMPTY_TRJ_REASON
    assert inspect_trj_file_bytes(_full_corrupt_bytes()) == CORRUPT_TRJ_REASON
    assert inspect_trj_file_bytes(_mild_corrupt_bytes()) == CORRUPT_TRJ_REASON
    assert inspect_trj_file_bytes(_valid_trj_bytes()) is None


def test_upload_form_rejects_corrupted_trj_instead_of_ingesting() -> None:
    full = build_trj_upload_form(filename="20260122_023450B_mp4_FULL_CORRUPT.trj", file_bytes=_full_corrupt_bytes())
    mild = build_trj_upload_form(filename="20260122_023450B_mp4_MILD_CORRUPT.trj", file_bytes=_mild_corrupt_bytes())
    valid = build_trj_upload_form(filename="ok.trj", file_bytes=_valid_trj_bytes())

    assert full.validation_status is False
    assert full.validation_errors == [CORRUPT_TRJ_REASON]
    assert mild.validation_status is False
    assert mild.validation_errors == [CORRUPT_TRJ_REASON]
    assert valid.validation_status is True
    assert valid.parsed_rows == []


def test_structured_corrupt_trj_does_not_fall_back_to_marker_rows() -> None:
    with pytest.raises(Exception):
        parse_trj_form_rows_from_bytes(_mild_corrupt_bytes(), filename="mild.trj")
    with pytest.raises(Exception):
        parse_trj_form_rows_from_bytes(_full_corrupt_bytes(), filename="full.trj")


def test_local_ingest_skips_corrupted_trj_files(monkeypatch) -> None:
    monkeypatch.setattr(trj_jobs, "get_settings", lambda: SimpleNamespace(gcs_bucket_name="bucket"))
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

    result = asyncio.run(
        trj_jobs.ingest_trj_files_async(
            project_id="P1",
            location_id="1",
            local_files=[
                ("ok.trj", _valid_trj_bytes()),
                ("20260122_023450B_mp4_FULL_CORRUPT.trj", _full_corrupt_bytes()),
                ("20260122_023450B_mp4_MILD_CORRUPT.trj", _mild_corrupt_bytes()),
            ],
            runtime=SimpleNamespace(parse_pool=None, pubsub=object()),
        )
    )

    assert result["ingested_objects"] == ["ok.trj"]
    assert result["trj_file_count"] == 1
    assert result["skipped_file_count"] == 2
    assert "20260122_023450B_mp4_FULL_CORRUPT.trj: corrupted TRJ file" in result["skipped_objects"]
    assert "20260122_023450B_mp4_MILD_CORRUPT.trj: corrupted TRJ file" in result["skipped_objects"]


@pytest.mark.parametrize("suffix", ["FULL_CORRUPT", "MILD_CORRUPT"])
def test_user_corrupt_trj_fixtures_are_rejected(suffix: str) -> None:
    path = Path.home() / "Downloads" / "files" / f"20260122_023450B_mp4_{suffix}.trj"
    if not path.is_file():
        pytest.skip(f"{path.name} is not on this machine")
    raw = path.read_bytes()
    assert inspect_trj_file_bytes(raw, filename=path.name) == CORRUPT_TRJ_REASON
    form = build_trj_upload_form(filename=path.name, file_bytes=raw)
    assert form.validation_status is False
    assert CORRUPT_TRJ_REASON in form.validation_errors
