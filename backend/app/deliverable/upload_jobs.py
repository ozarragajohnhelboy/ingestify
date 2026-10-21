"""Background deliverable upload jobs — accept fast, parse/load off the HTTP thread.

Job status is stored in a SQLite file shared by every uvicorn worker. An in-process
dict is not visible to the other worker, so a status poll can 404 after the upload
has already been committed to Postgres.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import sqlite3
import tempfile
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterator, Literal

from app.db import get_session_factory
from app.services import deliverable_store

logger = logging.getLogger(__name__)

JobStatus = Literal["queued", "running", "completed", "failed"]
_JOB_TTL_S = 6 * 3600
_MAX_JOBS = 200
_DB_ENV = "DELIVERABLE_UPLOAD_JOB_DB"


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


def _job_db_path() -> Path:
    override = (os.environ.get(_DB_ENV) or "").strip()
    if override:
        return Path(override)
    return Path(tempfile.gettempdir()) / "ingestify-deliverable-upload-jobs.sqlite"


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    path = _job_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL").fetchone()
        conn.execute("PRAGMA busy_timeout=30000")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS deliverable_upload_jobs (
                job_id TEXT PRIMARY KEY,
                request_id TEXT NOT NULL,
                status TEXT NOT NULL,
                total_files INTEGER NOT NULL,
                files_done INTEGER NOT NULL,
                registered_json TEXT,
                error TEXT,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _record_from_row(row: sqlite3.Row) -> DeliverableUploadJobRecord:
    raw_registered = row["registered_json"]
    registered = json.loads(raw_registered) if raw_registered else None
    return DeliverableUploadJobRecord(
        job_id=row["job_id"],
        request_id=row["request_id"],
        status=row["status"],
        total_files=int(row["total_files"]),
        files_done=int(row["files_done"]),
        registered=registered,
        error=row["error"],
        created_at=float(row["created_at"]),
        updated_at=float(row["updated_at"]),
    )


def _persist_record(record: DeliverableUploadJobRecord) -> None:
    registered_json = None
    if record.registered is not None:
        registered_json = json.dumps(record.registered, default=str)
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO deliverable_upload_jobs (
                job_id, request_id, status, total_files, files_done,
                registered_json, error, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(job_id) DO UPDATE SET
                request_id = excluded.request_id,
                status = excluded.status,
                total_files = excluded.total_files,
                files_done = excluded.files_done,
                registered_json = excluded.registered_json,
                error = excluded.error,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at
            """,
            (
                record.job_id,
                record.request_id,
                record.status,
                record.total_files,
                record.files_done,
                registered_json,
                record.error,
                record.created_at,
                record.updated_at,
            ),
        )


def _load_record(job_id: str) -> DeliverableUploadJobRecord | None:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM deliverable_upload_jobs WHERE job_id = ?",
            (job_id,),
        ).fetchone()
        if row is None:
            return None
        return _record_from_row(row)


def _delete_record(job_id: str) -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM deliverable_upload_jobs WHERE job_id = ?", (job_id,))


def _prune_old_jobs() -> None:
    with _connect() as conn:
        count = int(conn.execute("SELECT COUNT(*) FROM deliverable_upload_jobs").fetchone()[0])
        if count <= _MAX_JOBS:
            return
        cutoff = time.time() - _JOB_TTL_S
        conn.execute("DELETE FROM deliverable_upload_jobs WHERE created_at < ?", (cutoff,))


async def enqueue_deliverable_upload(work: DeliverableUploadWork) -> DeliverableUploadJobRecord:
    job_id = str(uuid.uuid4())
    record = DeliverableUploadJobRecord(
        job_id=job_id,
        request_id=work.request_id,
        status="queued",
        total_files=len(work.payloads),
    )
    await asyncio.to_thread(_prune_old_jobs)
    await asyncio.to_thread(_persist_record, record)
    asyncio.create_task(_run_deliverable_upload_job(job_id, work))
    return record


async def get_deliverable_upload_job(job_id: str) -> DeliverableUploadJobRecord | None:
    record = await asyncio.to_thread(_load_record, job_id.strip())
    if record is None:
        return None
    if time.time() - record.created_at > _JOB_TTL_S:
        await asyncio.to_thread(_delete_record, record.job_id)
        return None
    return record


def _mark(job_id: str, **changes: Any) -> None:
    record = _load_record(job_id)
    if record is None:
        return
    for key, value in changes.items():
        setattr(record, key, value)
    record.updated_at = time.time()
    _persist_record(record)


async def _run_deliverable_upload_job(job_id: str, work: DeliverableUploadWork) -> None:
    if await asyncio.to_thread(_load_record, job_id) is None:
        return
    await asyncio.to_thread(_mark, job_id, status="running")

    session_factory = get_session_factory()
    if session_factory is None:
        await asyncio.to_thread(_mark, job_id, status="failed", error="Database not configured")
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
        await asyncio.to_thread(
            _mark,
            job_id,
            status="completed",
            files_done=len(work.payloads),
            registered=registered,
            error=None,
        )
    except Exception as exc:
        logger.exception("deliverable async upload job %s failed", job_id)
        await asyncio.to_thread(
            _mark,
            job_id,
            status="failed",
            error=str(exc) or "Upload processing failed.",
        )
