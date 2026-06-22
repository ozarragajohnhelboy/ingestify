from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_db, get_session_factory
from app.services.async_contracts import AsyncJobStatusResponse, AsyncJobType
from app.services.async_jobs import (
    get_async_job_status,
    list_failed_async_jobs,
    maybe_fail_stale_async_job,
    maybe_requeue_stale_trj_job,
    request_async_job_abandon_for_retry,
    request_async_job_cancel,
)

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


class FailedJobsResponse(BaseModel):
    job_type: str | None
    count: int
    jobs: list[AsyncJobStatusResponse]


class CancelJobRequest(BaseModel):
    reason: str | None = None


@router.get("/failed", response_model=FailedJobsResponse)
def read_failed_jobs(
    job_type: AsyncJobType | None = Query(None, description="Filter by async job type"),
    project_id: str | None = Query(None, description="Filter by project id"),
    limit: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
) -> FailedJobsResponse:
    jobs = list_failed_async_jobs(db, job_type=job_type, project_id=project_id, limit=limit)
    return FailedJobsResponse(
        job_type=job_type.value if job_type else None,
        count=len(jobs),
        jobs=jobs,
    )


@router.get("/{job_id}", response_model=AsyncJobStatusResponse)
def read_job_status(job_id: str, db: Session = Depends(get_db)) -> AsyncJobStatusResponse:
    try:
        if maybe_requeue_stale_trj_job(db, job_id=job_id) or maybe_fail_stale_async_job(db, job_id=job_id):
            db.commit()
        return get_async_job_status(db, job_id=job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{job_id}/cancel", response_model=AsyncJobStatusResponse)
def cancel_job(job_id: str, body: CancelJobRequest | None = None, db: Session = Depends(get_db)) -> AsyncJobStatusResponse:
    try:
        request_async_job_cancel(db, job_id=job_id, reason=body.reason if body else None)
        db.commit()
        return get_async_job_status(db, job_id=job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{job_id}/abandon-for-retry", response_model=AsyncJobStatusResponse)
def abandon_job_for_retry(
    job_id: str,
    body: CancelJobRequest | None = None,
    db: Session = Depends(get_db),
) -> AsyncJobStatusResponse:
    try:
        request_async_job_abandon_for_retry(db, job_id=job_id, reason=body.reason if body else None)
        db.commit()
        return get_async_job_status(db, job_id=job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/{job_id}/events")
async def stream_job_status(job_id: str, request: Request):
    def format_event(event: str, payload: dict) -> str:
        return f"event: {event}\\ndata: {json.dumps(payload, default=str)}\\n\\n"

    async def event_generator():
        previous_status = None
        while True:
            if await request.is_disconnected():
                break

            session = get_session_factory()()
            try:
                if maybe_requeue_stale_trj_job(session, job_id=job_id) or maybe_fail_stale_async_job(session, job_id=job_id):
                    session.commit()
                status = get_async_job_status(session, job_id=job_id)
            except ValueError as exc:
                yield format_event("error", {"error": str(exc), "job_id": job_id})
                break
            finally:
                session.close()

            payload = status.model_dump(mode="json")
            progress_key = json.dumps(payload.get("progress"), sort_keys=True, default=str)
            next_status = (payload.get("status"), progress_key)
            if next_status != previous_status:
                previous_status = next_status
                yield format_event("status", payload)

            if payload.get("status") in {"completed", "failed"}:
                yield format_event("done", payload)
                break

            await asyncio.sleep(1.0)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
