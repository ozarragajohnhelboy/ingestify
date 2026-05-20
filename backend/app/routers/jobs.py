from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.services.async_contracts import AsyncJobStatusResponse
from app.services.async_jobs import get_async_job_status

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


@router.get("/{job_id}", response_model=AsyncJobStatusResponse)
def read_job_status(job_id: str, db: Session = Depends(get_db)) -> AsyncJobStatusResponse:
    try:
        return get_async_job_status(db, job_id=job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
