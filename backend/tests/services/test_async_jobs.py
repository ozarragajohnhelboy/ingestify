from __future__ import annotations

from app.services.async_contracts import AsyncJobType
from app.services.async_jobs import build_idempotency_key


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
