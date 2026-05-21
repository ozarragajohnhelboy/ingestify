from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.generator import DimJobTrans
from app.services.async_contracts import AsyncJobStatus, AsyncJobType, AsyncJobStatusResponse
from app.services import job_trans_store


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def build_idempotency_key(job_type: AsyncJobType, payload: dict[str, Any]) -> str:
    canonical = json.dumps(
        {"job_type": job_type.value, "payload": payload},
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def create_async_job(
    db: Session,
    *,
    job_type: AsyncJobType,
    correlation_id: str,
    idempotency_key: str,
    payload: dict[str, Any],
    project_ref: str | None = None,
) -> DimJobTrans:
    run = job_trans_store.create_processing_run(
        db,
        project_ref=project_ref,
        source="async_job",
        payload={
            "job_type": job_type.value,
            "request_id": correlation_id,
            "idempotency_key": idempotency_key,
            "requested_at": _utcnow().isoformat(),
            "result": None,
            "error": None,
            **payload,
        },
    )
    run.status = AsyncJobStatus.QUEUED.value
    run._payload_set("updated_at", _utcnow().isoformat())
    db.flush()
    return run


def find_async_job_by_idempotency_key(db: Session, *, idempotency_key: str) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.source == "async_job")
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
        .where(DimJobTrans.source == "async_job")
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
    uid = uuid.UUID(job_id)
    row = db.scalars(select(DimJobTrans).where(DimJobTrans.trans_id == uid)).first()
    if row is None:
        raise ValueError(f"Async job not found: {job_id}")
    row.status = status.value
    row._payload_set("updated_at", _utcnow().isoformat())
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


def list_failed_async_jobs(
    db: Session,
    *,
    job_type: AsyncJobType | None = None,
    limit: int = 25,
) -> list[AsyncJobStatusResponse]:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.source == "async_job")
        .where(DimJobTrans.payload["status"].astext == AsyncJobStatus.FAILED.value)
        .order_by(DimJobTrans.created_at.desc())
        .limit(max(1, min(limit, 100)))
    )
    if job_type is not None:
        stmt = stmt.where(DimJobTrans.payload["job_type"].astext == job_type.value)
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

    def _parse_iso(v: Any) -> datetime | None:
        if isinstance(v, datetime):
            return v
        if isinstance(v, str):
            try:
                return datetime.fromisoformat(v)
            except ValueError:
                return None
        return None

    return AsyncJobStatusResponse(
        job_id=str(row.trans_id),
        job_type=AsyncJobType(payload.get("job_type")),
        status=AsyncJobStatus(row.status),
        idempotency_key=payload.get("idempotency_key"),
        retry_count=int(payload.get("retry_count") or 0),
        retry_reason=payload.get("retry_reason"),
        error_code=payload.get("error_code"),
        error_stage=payload.get("error_stage"),
        requested_at=_parse_iso(requested_at),
        updated_at=_parse_iso(updated_at),
        result=payload.get("result"),
        error=payload.get("error"),
    )
