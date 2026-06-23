from __future__ import annotations

from app.services.worker_observability import (
    _error_code_for_exception,
    build_failure_metadata,
    merge_failure_payload,
)


def test_validation_error_code_for_value_error() -> None:
    assert _error_code_for_exception(ValueError("bad")) == "VALIDATION_ERROR"


def test_connection_error_code() -> None:
    assert _error_code_for_exception(ConnectionError("down")) == "QUEUE_CONNECTION_ERROR"


def test_build_failure_metadata_includes_retry_count() -> None:
    meta = build_failure_metadata(stage="db", exc=RuntimeError("x"), retry_count=2)
    assert meta["retry_count"] == 2
    assert meta["error_stage"] == "db"
    assert meta["error_code"] == "UNEXPECTED_ERROR"


def test_merge_failure_payload_preserves_job_id() -> None:
    merged = merge_failure_payload(
        {"job_id": "abc", "retry_count": 0},
        stage="transaction",
        exc=ValueError("missing"),
        retry_count=1,
    )
    assert merged["job_id"] == "abc"
    assert merged["retry_count"] == 1
    assert merged["error_code"] == "VALIDATION_ERROR"
