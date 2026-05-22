from __future__ import annotations

import logging
import time
from typing import Any

from sqlalchemy.orm import Session

from app.config import get_settings
from app.services.async_contracts import AsyncJobEnvelope, AsyncJobStatus
from app.services.async_jobs import set_async_job_status
from app.services.rabbitmq_client import publish_message
from app.services.worker_observability import build_failure_metadata, merge_failure_payload

logger = logging.getLogger(__name__)


def record_failure_and_maybe_requeue(
    session: Session,
    *,
    job_id: str,
    stage: str,
    exc: Exception,
    payload: dict[str, Any],
    republish_queue: str | None,
) -> bool:
    """
    Persist failure metadata. Re-publish to ``republish_queue`` when retries remain.

    Returns True if the message was requeued, False if marked terminal ``failed``.
    """
    settings = get_settings()
    retry_count = int(payload.get("retry_count") or 0) + 1
    meta = build_failure_metadata(stage=stage, exc=exc, retry_count=retry_count)
    max_retries = int(settings.worker_max_retries)
    if payload.get("job_type") == "trj_ingest":
        max_retries = max(max_retries, int(getattr(settings, "trj_worker_max_retries", 360)))

    if meta["error_code"] == "VALIDATION_ERROR":
        set_async_job_status(
            session,
            job_id=job_id,
            status=AsyncJobStatus.FAILED,
            error=str(exc),
            retry_reason=stage,
            error_code=meta["error_code"],
            error_stage=stage,
            retry_count=retry_count,
        )
        session.commit()
        logger.warning("Job %s failed at stage %s (validation, no retry)", job_id, stage)
        return False

    if retry_count <= max_retries:
        set_async_job_status(
            session,
            job_id=job_id,
            status=AsyncJobStatus.RETRYING,
            error=str(exc),
            retry_reason=stage,
            error_code=meta["error_code"],
            error_stage=stage,
            retry_count=retry_count,
        )
        session.commit()
        if republish_queue:
            retry_payload = merge_failure_payload(payload, stage=stage, exc=exc, retry_count=retry_count)
            delay_sec = max(0, int(settings.worker_retry_delay_ms)) / 1000.0
            if delay_sec > 0:
                time.sleep(delay_sec)
            publish_message(republish_queue, retry_payload)
            logger.info(
                "Requeued job %s on %s (retry %s/%s)",
                job_id,
                republish_queue,
                retry_count,
                max_retries,
            )
        return True

    set_async_job_status(
        session,
        job_id=job_id,
        status=AsyncJobStatus.FAILED,
        error=str(exc),
        retry_reason=stage,
        error_code=meta["error_code"],
        error_stage=stage,
        retry_count=retry_count,
    )
    session.commit()
    logger.warning("Job %s failed at stage %s after %s retries", job_id, stage, retry_count)
    return False


def failure_status_message(envelope: AsyncJobEnvelope, *, exc: Exception, stage: str, retry_count: int) -> dict[str, Any]:
    meta = build_failure_metadata(stage=stage, exc=exc, retry_count=retry_count)
    return {
        "job_id": envelope.job_id,
        "job_type": envelope.job_type.value,
        "correlation_id": envelope.correlation_id,
        "success": False,
        "result": None,
        "error": str(exc),
        "retry_reason": stage,
        "error_code": meta["error_code"],
        "error_stage": stage,
    }
