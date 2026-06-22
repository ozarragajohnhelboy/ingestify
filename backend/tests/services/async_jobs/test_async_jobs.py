from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.services.async_contracts import AsyncJobType
from app.services.async_jobs import build_idempotency_key
from app.services import async_jobs


def test_build_idempotency_key_is_stable_for_same_payload() -> None:
    payload = {"gcs_uri": "gs://b/o", "object_name": "Manual-counts/a.csv"}
    k1 = build_idempotency_key(AsyncJobType.UPLOAD_PLOT, payload)
    k2 = build_idempotency_key(AsyncJobType.UPLOAD_PLOT, payload)
    assert k1 == k2
    assert len(k1) == 64


def test_build_idempotency_key_differs_by_job_type() -> None:
    payload = {"project_id": "26-001", "location_id": "001"}
    plot = build_idempotency_key(AsyncJobType.UPLOAD_PLOT, payload)
    trj = build_idempotency_key(AsyncJobType.TRJ_INGEST, payload)
    assert plot != trj


def test_build_idempotency_key_differs_when_payload_changes() -> None:
    base = build_idempotency_key(AsyncJobType.TRJ_INGEST, {"project_id": "a", "location_id": "1"})
    changed = build_idempotency_key(AsyncJobType.TRJ_INGEST, {"project_id": "a", "location_id": "2"})
    assert base != changed


def _mock_timeout_settings(monkeypatch) -> None:
    class _S:
        async_job_timeout_queued_sec = 30
        async_job_timeout_processing_sec = 60
        async_job_timeout_retrying_sec = 45
        async_job_timeout_validating_sec = 15

    monkeypatch.setattr(async_jobs, "get_settings", lambda: _S())


def test_is_async_job_stale_true_when_elapsed_exceeds_timeout(monkeypatch) -> None:
    _mock_timeout_settings(monkeypatch)
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stale, elapsed, timeout = async_jobs.is_async_job_stale(
        status=async_jobs.AsyncJobStatus.DB_PROCESSING,
        requested_at=now - timedelta(minutes=3),
        updated_at=now - timedelta(seconds=61),
        now=now,
    )
    assert stale is True
    assert elapsed == 61
    assert timeout == 60


def test_is_async_job_stale_false_when_within_timeout(monkeypatch) -> None:
    _mock_timeout_settings(monkeypatch)
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stale, elapsed, timeout = async_jobs.is_async_job_stale(
        status=async_jobs.AsyncJobStatus.QUEUED,
        requested_at=now - timedelta(seconds=20),
        updated_at=None,
        now=now,
    )
    assert stale is False
    assert elapsed == 20
    assert timeout == 30


def test_is_async_job_stale_false_without_timestamps(monkeypatch) -> None:
    _mock_timeout_settings(monkeypatch)
    stale, elapsed, timeout = async_jobs.is_async_job_stale(
        status=async_jobs.AsyncJobStatus.RETRYING,
        requested_at=None,
        updated_at=None,
    )
    assert stale is False
    assert elapsed is None
    assert timeout == 45


def test_is_async_job_stale_caps_timeout_for_metrocount(monkeypatch) -> None:
    class _S:
        async_job_timeout_queued_sec = 1200
        async_job_timeout_processing_sec = 3600
        async_job_timeout_retrying_sec = 1800
        async_job_timeout_validating_sec = 900

    monkeypatch.setattr(async_jobs, "get_settings", lambda: _S())
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stale, elapsed, timeout = async_jobs.is_async_job_stale(
        status=async_jobs.AsyncJobStatus.DB_PROCESSING,
        requested_at=now - timedelta(minutes=8),
        updated_at=now - timedelta(seconds=550),
        job_type=async_jobs.AsyncJobType.METROCOUNT_PROCESS,
        now=now,
    )
    assert stale is False
    assert elapsed == 550
    assert timeout == 600


def test_is_async_job_stale_disabled_for_trj(monkeypatch) -> None:
    class _S:
        async_job_timeout_queued_sec = 30
        async_job_timeout_processing_sec = 60
        async_job_timeout_retrying_sec = 45
        async_job_timeout_validating_sec = 15

    monkeypatch.setattr(async_jobs, "get_settings", lambda: _S())
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stale, elapsed, timeout = async_jobs.is_async_job_stale(
        status=async_jobs.AsyncJobStatus.DB_PROCESSING,
        requested_at=now - timedelta(hours=3),
        updated_at=now - timedelta(hours=2),
        job_type=async_jobs.AsyncJobType.TRJ_INGEST,
        now=now,
    )
    assert stale is False
    assert elapsed is None
    assert timeout == 0
