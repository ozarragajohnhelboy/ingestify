from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.services.async_contracts import AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.worker_failures import failure_status_message, record_failure_and_maybe_requeue


@pytest.fixture
def mock_settings(monkeypatch):
    settings = SimpleNamespace(worker_max_retries=2, worker_retry_delay_ms=0)
    monkeypatch.setattr("app.services.worker_failures.get_settings", lambda: settings)
    return settings


def test_validation_error_fails_without_requeue(mock_settings, monkeypatch) -> None:
    session = MagicMock()
    status_calls: list[AsyncJobStatus] = []

    def _capture_status(_db, *, job_id, status, **kwargs):
        status_calls.append(status)

    publish_calls: list[str] = []
    monkeypatch.setattr("app.services.worker_failures.set_async_job_status", _capture_status)
    monkeypatch.setattr(
        "app.services.worker_failures.publish_message",
        lambda queue, payload: publish_calls.append(queue),
    )

    requeued = record_failure_and_maybe_requeue(
        session,
        job_id="job-1",
        stage="transaction",
        exc=ValueError("missing field"),
        payload={"retry_count": 0},
        republish_queue="ingest.txn",
    )

    assert requeued is False
    assert status_calls[-1] == AsyncJobStatus.FAILED
    assert publish_calls == []
    session.commit.assert_called()


def test_transient_error_requeues_until_max_retries(mock_settings, monkeypatch) -> None:
    session = MagicMock()
    status_calls: list[AsyncJobStatus] = []
    publish_calls: list[str] = []

    def _capture_status(_db, *, job_id, status, **kwargs):
        status_calls.append(status)

    monkeypatch.setattr("app.services.worker_failures.set_async_job_status", _capture_status)
    monkeypatch.setattr(
        "app.services.worker_failures.publish_message",
        lambda queue, payload: publish_calls.append(queue),
    )
    monkeypatch.setattr("app.services.worker_failures.time.sleep", lambda _s: None)

    requeued = record_failure_and_maybe_requeue(
        session,
        job_id="job-2",
        stage="db",
        exc=ConnectionError("broker down"),
        payload={"retry_count": 0},
        republish_queue="ingest.db",
    )

    assert requeued is True
    assert status_calls[-1] == AsyncJobStatus.RETRYING
    assert publish_calls == ["ingest.db"]


def test_terminal_fail_after_max_retries(mock_settings, monkeypatch) -> None:
    session = MagicMock()
    status_calls: list[AsyncJobStatus] = []

    def _capture_status(_db, *, job_id, status, **kwargs):
        status_calls.append(status)

    monkeypatch.setattr("app.services.worker_failures.set_async_job_status", _capture_status)
    monkeypatch.setattr("app.services.worker_failures.publish_message", lambda *_a, **_k: None)

    requeued = record_failure_and_maybe_requeue(
        session,
        job_id="job-3",
        stage="db",
        exc=RuntimeError("still failing"),
        payload={"retry_count": 2},
        republish_queue="ingest.db",
    )

    assert requeued is False
    assert status_calls[-1] == AsyncJobStatus.FAILED


def test_trj_transient_error_uses_trj_retry_budget(mock_settings, monkeypatch) -> None:
    mock_settings.trj_worker_max_retries = 360
    session = MagicMock()
    status_calls: list[AsyncJobStatus] = []
    publish_calls: list[str] = []

    def _capture_status(_db, *, job_id, status, **kwargs):
        status_calls.append(status)

    monkeypatch.setattr("app.services.worker_failures.set_async_job_status", _capture_status)
    monkeypatch.setattr(
        "app.services.worker_failures.publish_message",
        lambda queue, payload: publish_calls.append(queue),
    )
    monkeypatch.setattr("app.services.worker_failures.time.sleep", lambda _s: None)

    requeued = record_failure_and_maybe_requeue(
        session,
        job_id="job-trj",
        stage="db",
        exc=ConnectionError("internet down"),
        payload={"job_type": "trj_ingest", "retry_count": 2},
        republish_queue="ingest.db",
    )

    assert requeued is True
    assert status_calls[-1] == AsyncJobStatus.RETRYING
    assert publish_calls == ["ingest.db"]


def test_failure_status_message_shape() -> None:
    envelope = AsyncJobEnvelope(
        job_id="99",
        job_type=AsyncJobType.UPLOAD_PLOT,
        correlation_id="req-1",
        idempotency_key="key",
    )
    msg = failure_status_message(envelope, exc=RuntimeError("plot failed"), stage="db", retry_count=3)
    assert msg["success"] is False
    assert msg["job_id"] == "99"
    assert msg["job_type"] == "upload_plot"
    assert "plot failed" in msg["error"]
