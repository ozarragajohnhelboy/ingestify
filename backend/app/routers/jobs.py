from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.db import get_db
from app.db import get_session_factory
from app.services.async_contracts import AsyncJobStatusResponse
from app.services.async_jobs import get_async_job_status

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


@router.get("/{job_id}", response_model=AsyncJobStatusResponse)
def read_job_status(job_id: str, db: Session = Depends(get_db)) -> AsyncJobStatusResponse:
    try:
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
                status = get_async_job_status(session, job_id=job_id)
            except ValueError as exc:
                yield format_event("error", {"error": str(exc), "job_id": job_id})
                break
            finally:
                session.close()

            payload = status.model_dump(mode="json")
            if payload.get("status") != previous_status:
                previous_status = payload.get("status")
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
