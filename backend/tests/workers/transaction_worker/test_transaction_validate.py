from __future__ import annotations

import pytest

from app.services.async_contracts import AsyncJobEnvelope, AsyncJobType
from app.workers.transaction_worker import _validate_payload


def _envelope(job_type: AsyncJobType) -> AsyncJobEnvelope:
    return AsyncJobEnvelope(
        job_id="1",
        job_type=job_type,
        correlation_id="c",
        idempotency_key="k",
    )


def test_validate_plot_payload_ok() -> None:
    _validate_payload(
        _envelope(AsyncJobType.UPLOAD_PLOT),
        {"gcs_uri": "gs://b/x", "object_name": "a.csv"},
    )


def test_validate_plot_payload_missing_fields() -> None:
    with pytest.raises(ValueError, match="Plot payload"):
        _validate_payload(_envelope(AsyncJobType.UPLOAD_PLOT), {"gcs_uri": "gs://b/x"})


def test_validate_trj_payload_ok() -> None:
    _validate_payload(
        _envelope(AsyncJobType.TRJ_INGEST),
        {"project_id": "26-001", "location_id": "001"},
    )


def test_validate_metrocount_payload_ok() -> None:
    _validate_payload(
        _envelope(AsyncJobType.METROCOUNT_PROCESS),
        {"filename": "f.txt", "content_b64": "YWJj"},
    )
