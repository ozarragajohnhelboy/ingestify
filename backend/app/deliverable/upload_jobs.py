"""Background deliverable upload jobs — accept fast, parse/load off the HTTP thread."""
from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

from app.db import get_session_factory
from app.services import deliverable_store

logger = logging.getLogger(__name__)

JobStatus = Literal["queued", "running", "completed", "failed"]
_JOB_TTL_S = 6 * 3600
_MAX_JOBS = 200

_jobs: dict[str, "DeliverableUploadJobRecord"] = {}
_jobs_lock = asyncio.Lock()


@dataclass
class DeliverableUploadWork:
    payloads: list[tuple[str, bytes]]
    project_code: str | None
    location_index: str | None
    created_by: str | None
    request_id: str
    deliv_type_name: str | None = None
    file_overrides: list[dict[str, Any]] | None = None
    parent_trans_id: str | None = None
    fallback_as_supporting_file: bool | None = None
    allow_duplicate_reingest: bool = False
    save_worksheet_embedded_images: bool | None = None
    embedded_image_worksheet_blacklist: list[str] | None = None


@dataclass
class DeliverableUploadJobRecord:
    job_id: str
    request_id: str
    status: JobStatus
    total_files: int
    files_done: int = 0
    registered: list[dict[str, Any]] | None = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)


def _prune_old_jobs() -> None:
    if len(_jobs) <= _MAX_JOBS:
        return
    cutoff = time.time() - _JOB_TTL_S
    stale = [job_id for job_id, rec in _jobs.items() if rec.created_at < cutoff]
    for job_id in stale:
        _jobs.pop(job_id, None)


async def enqueue_deliverable_upload(work: DeliverableUploadWork) -> DeliverableUploadJobRecord:
    job_id = str(uuid.uuid4())
    record = DeliverableUploadJobRecord(
        job_id=job_id,
        request_id=work.request_id,
        status="queued",
        total_files=len(work.payloads),
    )
    async with _jobs_lock:
        _prune_old_jobs()
        _jobs[job_id] = record
    asyncio.create_task(_run_deliverable_upload_job(job_id, work))
    return record


async def get_deliverable_upload_job(job_id: str) -> DeliverableUploadJobRecord | None:
    async with _jobs_lock:
        rec = _jobs.get(job_id)
        if rec is None:
            return None
        if time.time() - rec.created_at > _JOB_TTL_S:
            _jobs.pop(job_id, None)
            return None
        return rec


async def _run_deliverable_upload_job(job_id: str, work: DeliverableUploadWork) -> None:
    async with _jobs_lock:
        record = _jobs.get(job_id)
        if record is None:
            return
        record.status = "running"
        record.updated_at = time.time()

    session_factory = get_session_factory()
    if session_factory is None:
        async with _jobs_lock:
            rec = _jobs.get(job_id)
            if rec:
                rec.status = "failed"
                rec.error = "Database not configured"
                rec.updated_at = time.time()
        return

    def _plot() -> list[dict[str, Any]]:
        with session_factory() as session:
            rows = deliverable_store.plot_deliverable_files(
                session,
                project_code=work.project_code,
                location_index=work.location_index,
                files=work.payloads,
                created_by=work.created_by,
                request_id=work.request_id,
                deliv_type_name=work.deliv_type_name,
                file_overrides=work.file_overrides,
                parent_trans_id=work.parent_trans_id,
                fallback_as_supporting_file=work.fallback_as_supporting_file,
                allow_duplicate_reingest=work.allow_duplicate_reingest,
                save_worksheet_embedded_images=work.save_worksheet_embedded_images,
                embedded_image_worksheet_blacklist=work.embedded_image_worksheet_blacklist,
            )
            session.commit()
            return rows

    try:
        registered = await asyncio.to_thread(_plot)
        async with _jobs_lock:
            rec = _jobs.get(job_id)
            if rec:
                rec.status = "completed"
                rec.files_done = rec.total_files
                rec.registered = registered
                rec.updated_at = time.time()
    except Exception as exc:
        logger.exception("deliverable async upload job %s failed", job_id)
        async with _jobs_lock:
            rec = _jobs.get(job_id)
            if rec:
                rec.status = "failed"
                rec.error = str(exc) or "Upload processing failed."
                rec.updated_at = time.time()
