from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.services.async_contracts import AsyncJobType
from app.services.async_jobs import build_idempotency_key
from app.services import async_jobs


class _FakeAsyncJobRow:
    def __init__(self, status: str, payload: dict | None = None) -> None:
        self.status = status
        self.payload = dict(payload or {})

    def _payload_set(self, key: str, value) -> None:
        self.payload[key] = value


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


def test_request_async_job_abandon_for_retry_marks_active_job_failed(monkeypatch) -> None:
    row = _FakeAsyncJobRow(
        async_jobs.AsyncJobStatus.DB_PROCESSING.value,
        {
            "project_id": "25-360104",
            "source_prefix": "10.04.2025_Saturday/",
            "source_prefixes": ["10.04.2025_Saturday/"],
        },
    )
    marked: list[tuple[dict, str]] = []
    monkeypatch.setattr(async_jobs, "get_async_job", lambda _db, *, job_id: row)
    monkeypatch.setattr(
        async_jobs,
        "_mark_matching_trj_runs_failed_for_retry",
        lambda _db, payload, message: marked.append((dict(payload), message)),
    )

    status = async_jobs.request_async_job_abandon_for_retry(
        SimpleNamespace(),
        job_id="job-1",
        reason="connection lost",
    )

    assert status == async_jobs.AsyncJobStatus.FAILED
    assert row.status == async_jobs.AsyncJobStatus.FAILED.value
    assert row.payload["cancel_requested"] is True
    assert row.payload["cancel_terminal_status"] == async_jobs.AsyncJobStatus.FAILED.value
    assert row.payload["retry_abandoned"] is True
    assert row.payload["error_code"] == "TRJ_CLIENT_RETRY_ABANDONED"
    assert marked and marked[-1][1] == "connection lost"


def test_request_async_job_abandon_for_retry_tags_already_failed_job(monkeypatch) -> None:
    # A job the worker/watchdog already failed before Retry was pressed must
    # still be tagged abandoned so it is excluded from the failed-jobs banner.
    row = _FakeAsyncJobRow(
        async_jobs.AsyncJobStatus.FAILED.value,
        {"project_id": "25-360104", "status": "failed", "error": "boom"},
    )
    marked: list[tuple[dict, str]] = []
    monkeypatch.setattr(async_jobs, "get_async_job", lambda _db, *, job_id: row)
    monkeypatch.setattr(
        async_jobs,
        "_mark_matching_trj_runs_failed_for_retry",
        lambda _db, payload, message: marked.append((dict(payload), message)),
    )

    status = async_jobs.request_async_job_abandon_for_retry(
        SimpleNamespace(),
        job_id="job-1",
        reason="connection lost",
    )

    assert status == async_jobs.AsyncJobStatus.FAILED
    assert row.payload["retry_abandoned"] is True
    assert row.payload["error_code"] == "TRJ_CLIENT_RETRY_ABANDONED"
    # Already-terminal: we tag it, but don't fabricate cancel bookkeeping.
    assert "cancel_requested" not in row.payload
    assert marked and marked[-1][1] == "connection lost"


def test_request_async_job_abandon_for_retry_leaves_completed_job_terminal(monkeypatch) -> None:
    row = _FakeAsyncJobRow(async_jobs.AsyncJobStatus.COMPLETED.value, {"status": "completed"})
    monkeypatch.setattr(async_jobs, "get_async_job", lambda _db, *, job_id: row)

    status = async_jobs.request_async_job_abandon_for_retry(SimpleNamespace(), job_id="job-1")

    assert status == async_jobs.AsyncJobStatus.COMPLETED
    assert row.status == async_jobs.AsyncJobStatus.COMPLETED.value
    assert "cancel_requested" not in row.payload
