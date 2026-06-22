from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.generator import DimJobTrans
from app.services.async_contracts import AsyncJobEnvelope, AsyncJobStatus, AsyncJobType, AsyncJobStatusResponse
from app.services import job_trans_store
from app.services.rabbitmq_client import publish_message

_ASYNC_JOB_DIM_SOURCES = ("async_job", "mc")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _parse_iso_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value)
        except ValueError:
            return None
    return None


def _stale_timeout_seconds(status: AsyncJobStatus, job_type: AsyncJobType | None = None) -> int:
    settings = get_settings()
    if status in {AsyncJobStatus.QUEUED, AsyncJobStatus.DB_QUEUED}:
        timeout = max(0, int(settings.async_job_timeout_queued_sec))
    elif status == AsyncJobStatus.DB_PROCESSING:
        timeout = max(0, int(settings.async_job_timeout_processing_sec))
    elif status == AsyncJobStatus.RETRYING:
        timeout = max(0, int(settings.async_job_timeout_retrying_sec))
    elif status in {AsyncJobStatus.VALIDATING, AsyncJobStatus.STATUS_QUEUED}:
        timeout = max(0, int(settings.async_job_timeout_validating_sec))
    else:
        timeout = 0

    # MetroCount uploads are expected to complete quickly and should fail fast when stalled.
    if job_type == AsyncJobType.METROCOUNT_PROCESS and timeout > 0:
        if status in {AsyncJobStatus.QUEUED, AsyncJobStatus.DB_QUEUED, AsyncJobStatus.VALIDATING, AsyncJobStatus.STATUS_QUEUED}:
            return min(timeout, 300)
        if status == AsyncJobStatus.DB_PROCESSING:
            return min(timeout, 600)
        if status == AsyncJobStatus.RETRYING:
            return min(timeout, 450)
    # TRJ jobs may wait out local/browser internet interruptions and can run
    # much longer than the generic watchdog window.
    if job_type == AsyncJobType.TRJ_INGEST:
        return 0
    return timeout


def is_async_job_stale(
    *,
    status: AsyncJobStatus,
    requested_at: datetime | None,
    updated_at: datetime | None,
    job_type: AsyncJobType | None = None,
    now: datetime | None = None,
) -> tuple[bool, int | None, int]:
    timeout_seconds = _stale_timeout_seconds(status, job_type)
    if timeout_seconds <= 0:
        return False, None, timeout_seconds

    current = now or _utcnow()
    reference = updated_at or requested_at
    if reference is None:
        return False, None, timeout_seconds
    if reference.tzinfo is None:
        reference = reference.replace(tzinfo=timezone.utc)

    elapsed_seconds = int((current - reference).total_seconds())
    if elapsed_seconds < timeout_seconds:
        return False, elapsed_seconds, timeout_seconds
    return True, elapsed_seconds, timeout_seconds


def maybe_fail_stale_async_job(db: Session, *, job_id: str, now: datetime | None = None) -> bool:
    row = get_async_job(db, job_id=job_id)
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")

    try:
        status = AsyncJobStatus(row.status)
    except ValueError:
        return False

    if status in {AsyncJobStatus.COMPLETED, AsyncJobStatus.FAILED, AsyncJobStatus.CANCELED}:
        return False

    payload = row.payload or {}
    raw_job_type = payload.get("job_type")
    try:
        job_type = AsyncJobType(raw_job_type) if raw_job_type else None
    except ValueError:
        job_type = None

    stale, elapsed, timeout = is_async_job_stale(
        status=status,
        requested_at=_parse_iso_datetime(payload.get("requested_at")),
        updated_at=_parse_iso_datetime(payload.get("updated_at")),
        job_type=job_type,
        now=now,
    )
    if not stale:
        return False

    elapsed_text = f"{elapsed}s" if elapsed is not None else "unknown duration"
    set_async_job_status(
        db,
        job_id=job_id,
        status=AsyncJobStatus.FAILED,
        error=(
            f"Job auto-failed by stale watchdog after {elapsed_text} in '{status.value}' "
            f"(timeout={timeout}s)."
        ),
        retry_reason="watchdog",
        error_code="JOB_STALE_TIMEOUT",
        error_stage=f"watchdog:{status.value}",
    )
    return True


def maybe_requeue_stale_trj_job(db: Session, *, job_id: str, now: datetime | None = None) -> bool:
    row = get_async_job(db, job_id=job_id)
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")

    payload = row.payload or {}
    if payload.get("job_type") != AsyncJobType.TRJ_INGEST.value:
        return False

    try:
        status = AsyncJobStatus(row.status)
    except ValueError:
        return False

    requeue_statuses = {
        AsyncJobStatus.QUEUED,
        AsyncJobStatus.DB_QUEUED,
        AsyncJobStatus.DB_PROCESSING,
        AsyncJobStatus.RETRYING,
    }
    if status not in requeue_statuses:
        return False

    settings = get_settings()
    timeout_seconds = max(0, int(getattr(settings, "trj_stale_requeue_sec", 600)))
    if timeout_seconds <= 0:
        return False

    current = now or _utcnow()
    reference = _parse_iso_datetime(payload.get("updated_at")) or _parse_iso_datetime(payload.get("requested_at"))
    if reference is None:
        return False
    if reference.tzinfo is None:
        reference = reference.replace(tzinfo=timezone.utc)

    elapsed_seconds = int((current - reference).total_seconds())
    if elapsed_seconds < timeout_seconds:
        return False

    retry_count = int(payload.get("retry_count") or 0) + 1
    set_async_job_status(
        db,
        job_id=job_id,
        status=AsyncJobStatus.RETRYING,
        error=(
            f"TRJ job requeued by watchdog after {elapsed_seconds}s without progress "
            f"in '{status.value}'."
        ),
        retry_reason="watchdog",
        error_code="TRJ_STALE_REQUEUED",
        error_stage=f"watchdog:{status.value}",
        retry_count=retry_count,
    )

    envelope = AsyncJobEnvelope(
        job_id=job_id,
        job_type=AsyncJobType.TRJ_INGEST,
        correlation_id=str(payload.get("request_id") or "watchdog"),
        idempotency_key=str(payload.get("idempotency_key") or build_idempotency_key(
            AsyncJobType.TRJ_INGEST,
            {
                "project_id": payload.get("project_id"),
                "location_id": payload.get("location_id"),
                "source_prefix": payload.get("source_prefix"),
            },
        )),
        retry_count=retry_count,
        retry_reason="watchdog",
        error_code="TRJ_STALE_REQUEUED",
        error_stage=f"watchdog:{status.value}",
    )
    db.flush()
    queue_name = settings.queue_db if status in {AsyncJobStatus.DB_QUEUED, AsyncJobStatus.DB_PROCESSING} else settings.queue_transaction
    publish_message(queue_name, envelope.model_dump(mode="json"))
    return True


def request_async_job_cancel(db: Session, *, job_id: str, reason: str | None = None) -> AsyncJobStatus:
    row = get_async_job(db, job_id=job_id)
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")

    try:
        status = AsyncJobStatus(row.status)
    except ValueError:
        raise ValueError(f"Async job has unsupported status: {row.status}")

    if status in {AsyncJobStatus.COMPLETED, AsyncJobStatus.FAILED, AsyncJobStatus.CANCELED}:
        return status

    row._payload_set("cancel_requested", True)
    row._payload_set("cancel_reason", reason or "Canceled by user.")
    row._payload_set("updated_at", _utcnow().isoformat())

    if status in {AsyncJobStatus.QUEUED, AsyncJobStatus.DB_QUEUED, AsyncJobStatus.RETRYING}:
        row.status = AsyncJobStatus.CANCELED.value
        row._payload_set("status", AsyncJobStatus.CANCELED.value)
        row._payload_set("error", reason or "Canceled by user before processing started.")
        return AsyncJobStatus.CANCELED

    row.status = AsyncJobStatus.CANCELING.value
    row._payload_set("status", AsyncJobStatus.CANCELING.value)
    row._payload_set("error", reason or "Cancel requested. Waiting for worker to stop.")
    return AsyncJobStatus.CANCELING


def _mark_matching_trj_runs_failed_for_retry(db: Session, payload: dict[str, Any], message: str) -> None:
    source_prefixes = payload.get("source_prefixes")
    if not isinstance(source_prefixes, list):
        source_prefixes = []
    prefixes = [
        str(value or "").strip()
        for value in [payload.get("source_prefix"), *source_prefixes]
        if str(value or "").strip()
    ]
    source_prefix = prefixes[0] if prefixes else ""
    source_prefixes_text = ";".join(prefixes)
    project_id = str(payload.get("project_id") or "").strip()
    if not project_id and not source_prefixes_text:
        return

    patch = json.dumps(
        {
            "status": AsyncJobStatus.FAILED.value,
            "error": message,
            "retry_reason": "client_retry",
            "error_code": "TRJ_CLIENT_RETRY_ABANDONED",
            "error_stage": "client_retry",
        }
    )
    db.execute(
        text(
            """
            UPDATE dim_job_trans
               SET payload = COALESCE(payload, '{}'::jsonb) || CAST(:patch AS jsonb)
             WHERE source = 'trj_upload_app'
               AND trans_type = 'trj_ingest_run'
               AND COALESCE(payload->>'status', '') IN ('processing', 'queued', 'retrying')
               AND (
                    :project_id = ''
                    OR payload->'extra_params'->>'project_id' = :project_id
                    OR payload->>'project_code' = :project_id
               )
               AND (
                    :source_prefixes_text = ''
                    OR payload->>'source_prefix' = :source_prefix
                    OR POSITION(COALESCE(payload->>'source_prefix', '') IN :source_prefixes_text) > 0
                    OR POSITION(:source_prefix IN COALESCE(payload->>'source_prefix', '')) > 0
               )
            """
        ),
        {
            "patch": patch,
            "project_id": project_id,
            "source_prefix": source_prefix,
            "source_prefixes_text": source_prefixes_text,
        },
    )


def request_async_job_abandon_for_retry(db: Session, *, job_id: str, reason: str | None = None) -> AsyncJobStatus:
    row = get_async_job(db, job_id=job_id)
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")

    try:
        status = AsyncJobStatus(row.status)
    except ValueError:
        raise ValueError(f"Async job has unsupported status: {row.status}")

    if status in {AsyncJobStatus.COMPLETED, AsyncJobStatus.CANCELED}:
        return status

    message = reason or "Previous TRJ run abandoned so a fresh retry can start."

    # Always tag the abandon markers first so the job is excluded from the
    # "failed jobs need attention" sweep regardless of whether it was still
    # running or had already been failed (by the worker or stale watchdog) by
    # the time the client pressed Retry.
    row._payload_set("retry_abandoned", True)
    row._payload_set("retry_reason", "client_retry")
    row._payload_set("error_code", "TRJ_CLIENT_RETRY_ABANDONED")
    row._payload_set("error_stage", "client_retry")
    row._payload_set("updated_at", _utcnow().isoformat())

    if status == AsyncJobStatus.FAILED:
        _mark_matching_trj_runs_failed_for_retry(db, row.payload or {}, message)
        return status

    row._payload_set("cancel_requested", True)
    row._payload_set("cancel_reason", message)
    row._payload_set("cancel_terminal_status", AsyncJobStatus.FAILED.value)
    row.status = AsyncJobStatus.FAILED.value
    row._payload_set("status", AsyncJobStatus.FAILED.value)
    row._payload_set("job_status", AsyncJobStatus.FAILED.value)
    row._payload_set("error", message)
    _mark_matching_trj_runs_failed_for_retry(db, row.payload or {}, message)
    return AsyncJobStatus.FAILED


def is_async_job_cancel_requested(db: Session, *, job_id: str) -> bool:
    row = get_async_job(db, job_id=job_id)
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")
    payload = row.payload or {}
    try:
        status = AsyncJobStatus(row.status)
    except ValueError:
        return bool(payload.get("cancel_requested"))
    return bool(payload.get("cancel_requested")) or status in {AsyncJobStatus.CANCELING, AsyncJobStatus.CANCELED}


def build_idempotency_key(job_type: AsyncJobType, payload: dict[str, Any]) -> str:
    canonical = json.dumps(
        {"job_type": job_type.value, "payload": payload},
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _async_job_dim_source(job_type: AsyncJobType) -> str:
    if job_type == AsyncJobType.METROCOUNT_PROCESS:
        return "mc"
    return "async_job"


def create_async_job(
    db: Session,
    *,
    job_type: AsyncJobType,
    correlation_id: str,
    idempotency_key: str,
    payload: dict[str, Any],
    project_ref: str | None = None,
    created_by: str | None = None,
) -> DimJobTrans:
    job_payload = {
        "job_type": job_type.value,
        "request_id": correlation_id,
        "idempotency_key": idempotency_key,
        "requested_at": _utcnow().isoformat(),
        "result": None,
        "error": None,
        **payload,
        **({"created_by": created_by} if created_by else {}),
    }
    if job_type == AsyncJobType.METROCOUNT_PROCESS:
        if payload.get("content_hash"):
            job_payload["file_hash"] = str(payload.get("content_hash"))
        run = job_trans_store.create_mc_dim_job_trans(
            db,
            project_ref=project_ref,
            file_name=str(payload.get("filename") or "") or None,
            object_etag=str(payload.get("content_hash") or "") or None,
            file_size_bytes=int(payload["file_size_bytes"]) if payload.get("file_size_bytes") is not None else None,
            payload=job_payload,
            created_by=created_by,
            status="pending",
        )
    else:
        run = job_trans_store.create_processing_run(
            db,
            project_ref=project_ref,
            source=_async_job_dim_source(job_type),
            created_by=created_by,
            payload=job_payload,
        )
    run.status = AsyncJobStatus.QUEUED.value
    run._payload_set("updated_at", _utcnow().isoformat())
    db.flush()
    return run


def find_async_job_by_idempotency_key(db: Session, *, idempotency_key: str) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.source.in_(_ASYNC_JOB_DIM_SOURCES))
        .where(DimJobTrans.payload["idempotency_key"].astext == idempotency_key)
        .order_by(DimJobTrans.created_at.desc())
        .limit(1)
    )
    return db.scalars(stmt).first()


def find_completed_async_job_by_idempotency_key(
    db: Session,
    *,
    idempotency_key: str,
    exclude_job_id: str | None = None,
) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.source.in_(_ASYNC_JOB_DIM_SOURCES))
        .where(DimJobTrans.payload["idempotency_key"].astext == idempotency_key)
        .where(DimJobTrans.payload["status"].astext == AsyncJobStatus.COMPLETED.value)
        .order_by(DimJobTrans.created_at.desc())
        .limit(1)
    )
    if exclude_job_id:
        stmt = stmt.where(DimJobTrans.trans_id != uuid.UUID(exclude_job_id))
    return db.scalars(stmt).first()


def get_async_job(db: Session, *, job_id: str) -> DimJobTrans | None:
    uid = uuid.UUID(job_id)
    return db.scalars(select(DimJobTrans).where(DimJobTrans.trans_id == uid)).first()


def get_async_job_payload(db: Session, *, job_id: str) -> dict[str, Any]:
    row = get_async_job(db, job_id=job_id)
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")
    return dict(row.payload or {})


def set_async_job_status(
    db: Session,
    *,
    job_id: str,
    status: AsyncJobStatus,
    result: dict[str, Any] | None = None,
    error: str | None = None,
    retry_reason: str | None = None,
    error_code: str | None = None,
    error_stage: str | None = None,
    retry_count: int | None = None,
    flush: bool = True,
) -> None:
    from app.processors.metrocount import MC_DIM_JOB_TRANS_SOURCE, MC_DIM_JOB_TRANS_TYPE

    uid = uuid.UUID(job_id)
    row = db.scalars(select(DimJobTrans).where(DimJobTrans.trans_id == uid)).first()
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")
    ingest_status = row._payload_get("ingest_status")
    row._payload_set("updated_at", _utcnow().isoformat())
    row._payload_set("job_status", status.value)
    row.status = status.value
    row._payload_set("status", status.value)
    if (
        row.source == MC_DIM_JOB_TRANS_SOURCE
        and row.trans_type == MC_DIM_JOB_TRANS_TYPE
        and ingest_status
    ):
        row._payload_set("ingest_status", ingest_status)
    if (
        row.source == MC_DIM_JOB_TRANS_SOURCE
        and row.trans_type == MC_DIM_JOB_TRANS_TYPE
        and status == AsyncJobStatus.COMPLETED
    ):
        row._payload_set("ingest_status", "downloaded")
    if result is not None:
        row._payload_set("result", result)
    if error is not None:
        row._payload_set("error", error)
    if retry_reason is not None:
        row._payload_set("retry_reason", retry_reason)
    if error_code is not None:
        row._payload_set("error_code", error_code)
    if error_stage is not None:
        row._payload_set("error_stage", error_stage)
    if retry_count is not None:
        row._payload_set("retry_count", retry_count)
    if flush:
        db.flush()


def set_async_job_progress(
    db: Session,
    *,
    job_id: str,
    progress: dict[str, Any],
    flush: bool = True,
) -> None:
    uid = uuid.UUID(job_id)
    row = db.scalars(select(DimJobTrans).where(DimJobTrans.trans_id == uid)).first()
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")
    row._payload_set("updated_at", _utcnow().isoformat())
    row._payload_set("progress", progress)
    if flush:
        db.flush()


def list_failed_async_jobs(
    db: Session,
    *,
    job_type: AsyncJobType | None = None,
    project_id: str | None = None,
    limit: int = 25,
) -> list[AsyncJobStatusResponse]:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.source.in_(_ASYNC_JOB_DIM_SOURCES))
        .where(DimJobTrans.payload["status"].astext == AsyncJobStatus.FAILED.value)
        .where(text("COALESCE(payload->>'retry_abandoned', 'false') <> 'true'"))
        .where(text("COALESCE(payload->>'error_code', '') <> 'TRJ_CLIENT_RETRY_ABANDONED'"))
        .order_by(DimJobTrans.created_at.desc())
        .limit(max(1, min(limit, 100)))
    )
    if job_type is not None:
        stmt = stmt.where(DimJobTrans.payload["job_type"].astext == job_type.value)
    if project_id:
        # Only surface failures for the project the user is working on; a failed
        # job from an unrelated project is noise on this screen.
        stmt = stmt.where(DimJobTrans.payload["project_id"].astext == project_id)
    rows = db.scalars(stmt).all()
    return [get_async_job_status(db, job_id=str(row.trans_id)) for row in rows]


def get_async_job_status(db: Session, *, job_id: str) -> AsyncJobStatusResponse:
    uid = uuid.UUID(job_id)
    row = db.scalars(select(DimJobTrans).where(DimJobTrans.trans_id == uid)).first()
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")

    payload = row.payload or {}
    requested_at = payload.get("requested_at")
    updated_at = payload.get("updated_at")

    return AsyncJobStatusResponse(
        job_id=str(row.trans_id),
        job_type=AsyncJobType(payload.get("job_type")),
        status=AsyncJobStatus(row.status),
        idempotency_key=payload.get("idempotency_key"),
        retry_count=int(payload.get("retry_count") or 0),
        retry_reason=payload.get("retry_reason"),
        error_code=payload.get("error_code"),
        error_stage=payload.get("error_stage"),
        requested_at=_parse_iso_datetime(requested_at),
        updated_at=_parse_iso_datetime(updated_at),
        result=payload.get("result"),
        progress=payload.get("progress"),
        error=payload.get("error"),
    )
