from __future__ import annotations

import base64
import hashlib
import logging
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db, get_session_factory
from app.processors.metrocount import (
    mc_volume_requires_direction_choice,
    MC_DIM_JOB_TRANS_SOURCES,
    parse_mc_txt_file,
    validate_mc_preupload_file,
    validate_mc_filename,
)
from app.rate_limit import limiter
from app.services.async_contracts import AsyncJobAcceptedResponse, AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.async_jobs import build_idempotency_key, create_async_job, set_async_job_status
from app.services.rabbitmq_client import publish_message
from app.services import job_trans_store

router = APIRouter(prefix="/api/metrocount", tags=["metrocount"])
settings = get_settings()
_RL_PROCESS = f"{settings.rate_limit_multipart_per_min}/minute"
_RL_EXISTING = f"{settings.rate_limit_metrocount_existing_per_min}/minute"
logger = logging.getLogger(__name__)


def _validate_metrocount_payload_or_raise(*, file_name: str, payload: bytes) -> None:
    suffix = Path(file_name).suffix.lower() or ".txt"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(payload)
        tmp_path = Path(tmp.name)
    try:
        validation_errors, _ = validate_mc_preupload_file(tmp_path, original_filename=file_name)
        if validation_errors:
            # Surface the first actionable validation error during enqueue.
            raise HTTPException(status_code=400, detail=validation_errors[0])
    finally:
        tmp_path.unlink(missing_ok=True)


from app.services.metrocount_project import effective_metrocount_project_ref as _effective_metrocount_project_ref


class MetroCountProcessResponse(BaseModel):
    kind: Literal["class", "volume"]
    source_file: str
    site_name: str
    row_count: int
    meta: dict[str, Any]
    rows: list[dict[str, Any]]
    db_saved: bool
    duplicate_skipped: bool
    inserted_count: int
    run_trans_id: str | None = None
    source_trans_id: str | None = None
    existing_trans_id: str | None = None
    overwritten: bool = False
    validation_report: dict[str, Any] | None = None


class MetroCountExistingCheckRequest(BaseModel):
    file_names: list[str]
    project_ref: str | None = None
    # sha256 hex of each file's raw bytes, aligned by index with file_names.
    # When present, duplicates are detected by content hash (robust against
    # filename suffixes / project-ID differences) rather than by filename.
    file_hashes: list[str] | None = None


class MetroCountExistingFile(BaseModel):
    file_name: str
    trans_id: str
    created_at: datetime | None = None
    stored_file_hash: str | None = None
    filename_conflict: bool = False
    changes_found: bool = False
    # When content matches an existing row under a different stored filename.
    matched_file_name: str | None = None


class MetroCountExistingCheckResponse(BaseModel):
    total_checked: int
    existing: list[MetroCountExistingFile]


class MetroCountProcessAcceptedResponse(AsyncJobAcceptedResponse):
    pass


class MetroCountBulkProcessResponse(BaseModel):
    total_files: int
    processed_files: int
    total_inserted: int
    files: list[MetroCountProcessResponse]


class MetroCountBulkAcceptedFile(BaseModel):
    file_name: str
    job_id: str
    status: AsyncJobStatus
    error: str | None = None


class MetroCountBulkProcessAcceptedResponse(BaseModel):
    total_files: int
    queued_files: int
    failed_files: int
    queue: str
    request_id: str
    files: list[MetroCountBulkAcceptedFile]


class MetroCountPrevalidationFile(BaseModel):
    file_name: str
    kind: Literal["class", "volume"] | None = None
    ok: bool
    errors: list[str]
    requires_direction_choice: bool = False


class MetroCountPrevalidationResponse(BaseModel):
    total_files: int
    ok_files: int
    failed_files: int
    files: list[MetroCountPrevalidationFile]


def _check_existing_metrocount_sources(
    *,
    db: Session,
    file_names: list[str],
    file_hashes: list[str] | None = None,
    project_ref: str | None = None,
) -> MetroCountExistingCheckResponse:
    names = [str(name).strip() for name in (file_names or [])]
    hashes = [str(h).strip().lower() if h else "" for h in (file_hashes or [])]
    requested = [name for name in names if name]
    if not requested:
        return MetroCountExistingCheckResponse(total_checked=0, existing=[])

    found: dict[str, MetroCountExistingFile] = {}

    # Hash and filename checks are scoped to the effective project (real ID or
    # NO_PROJ_ID). The same bytes may exist under another project without
    # blocking upload to this one.
    for idx, file_name in enumerate(names):
        if not file_name:
            continue

        file_hash = hashes[idx] if idx < len(hashes) else ""
        lookup_project_ref = _effective_metrocount_project_ref(project_ref)

        project = job_trans_store.ensure_project(db, lookup_project_ref)
        if project is None:
            continue

        key = f"name:{file_name.strip().lower()}"
        existing_file = found.get(key)

        hash_row = None
        if file_hash:
            hash_row = job_trans_store.find_existing_source_by_hash(
                db,
                proj_id=project.proj_id,
                source=MC_DIM_JOB_TRANS_SOURCES,
                content_hash=file_hash,
            )
            if hash_row is not None and existing_file is None:
                stored_name = str(hash_row.file_name or "").strip()
                upload_name = str(file_name).strip()
                matched_name = stored_name if stored_name.lower() != upload_name.lower() else None
                found[key] = MetroCountExistingFile(
                    file_name=upload_name,
                    trans_id=str(hash_row.trans_id),
                    created_at=hash_row.created_at,
                    stored_file_hash=job_trans_store.stored_metrocount_file_hash(hash_row) or None,
                    filename_conflict=False,
                    changes_found=False,
                    matched_file_name=matched_name,
                )
                existing_file = found[key]

        existing_rows = job_trans_store.find_existing_sources_by_filenames(
            db,
            proj_id=project.proj_id,
            source=MC_DIM_JOB_TRANS_SOURCES,
            file_names=[file_name],
        )

        if not existing_rows:
            continue

        latest = existing_rows[0]
        stored_hash = job_trans_store.stored_metrocount_file_hash(latest)
        changes_found = bool(file_hash and stored_hash and file_hash != stored_hash)
        existing_file = found.get(key)
        if existing_file is None:
            found[key] = MetroCountExistingFile(
                file_name=str(file_name),
                trans_id=str(latest.trans_id),
                created_at=latest.created_at,
                stored_file_hash=stored_hash or None,
                filename_conflict=True,
                changes_found=changes_found,
            )
        else:
            existing_file.filename_conflict = True
            if stored_hash:
                existing_file.stored_file_hash = stored_hash
            existing_file.changes_found = existing_file.changes_found or changes_found

    existing_sorted = sorted(found.values(), key=lambda row: row.file_name.lower())
    return MetroCountExistingCheckResponse(total_checked=len(requested), existing=existing_sorted)


# Sync single-file prepare/insert helpers removed — async worker uses metrocount_jobs.process_metrocount_payload.


# Sync MetroCount upload endpoints removed — production flow uses POST /process/bulk/async only.


@router.post("/process", response_model=MetroCountProcessResponse, include_in_schema=False)
@limiter.limit(_RL_PROCESS)
async def process_txt_file(
    request: Request,
    file: Annotated[UploadFile, File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountProcessResponse:
    del request, file, project_ref, movement_dir_1, movement_dir_2, movement_override, db
    raise HTTPException(
        status_code=410,
        detail="Sync MetroCount upload removed. Use POST /api/metrocount/process/bulk/async instead.",
    )


@router.post("/process/bulk", response_model=MetroCountBulkProcessResponse, include_in_schema=False)
@limiter.limit(_RL_PROCESS)
async def process_txt_files_bulk(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountBulkProcessResponse:
    del request, files, project_ref, movement_dir_1, movement_dir_2, movement_override, db
    raise HTTPException(
        status_code=410,
        detail="Sync MetroCount bulk upload removed. Use POST /api/metrocount/process/bulk/async instead.",
    )


@router.post("/existing", response_model=MetroCountExistingCheckResponse)
@limiter.limit(_RL_EXISTING)
async def check_existing_files(
    request: Request,
    payload: MetroCountExistingCheckRequest,
    db: Session = Depends(get_db),
) -> MetroCountExistingCheckResponse:
    del request
    return _check_existing_metrocount_sources(
        db=db,
        file_names=payload.file_names,
        file_hashes=payload.file_hashes,
        project_ref=payload.project_ref,
    )


@router.post("/validate/bulk", response_model=MetroCountPrevalidationResponse)
@limiter.limit(_RL_PROCESS)
async def validate_txt_files_bulk(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
) -> MetroCountPrevalidationResponse:
    del request
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required")

    results: list[MetroCountPrevalidationFile] = []
    for upload in files:
        file_name = upload.filename or ""
        payload = await upload.read()
        suffix = Path(file_name).suffix.lower() or ".txt"

        if not file_name:
            results.append(MetroCountPrevalidationFile(file_name="", kind=None, ok=False, errors=["Missing filename"]))
            continue
        if suffix not in {".txt", ".prn"}:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=["Only .txt or .prn MetroCount files are supported"],
                )
            )
            continue
        filename_error = validate_mc_filename(file_name)
        if filename_error:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=[filename_error],
                )
            )
            continue
        if not payload:
            results.append(MetroCountPrevalidationFile(file_name=file_name, kind=None, ok=False, errors=["Empty file"]))
            continue
        if b"\x00" in payload:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=["Binary/corrupt TXT is not supported"],
                )
            )
            continue
        try:
            payload.decode("utf-8")
        except UnicodeDecodeError:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=["TXT must be UTF-8/ASCII readable"],
                )
            )
            continue

        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(payload)
            tmp_path = Path(tmp.name)

        requires_direction_choice = False
        try:
            errors, kind = validate_mc_preupload_file(tmp_path, original_filename=file_name)
            if kind == "volume" and len(errors) == 0:
                parsed = parse_mc_txt_file(tmp_path)
                if parsed:
                    requires_direction_choice = mc_volume_requires_direction_choice(
                        parsed,
                        original_filename=file_name,
                    )
        finally:
            tmp_path.unlink(missing_ok=True)

        results.append(
            MetroCountPrevalidationFile(
                file_name=file_name,
                kind=kind,
                ok=len(errors) == 0,
                errors=errors,
                requires_direction_choice=requires_direction_choice,
            )
        )

    ok_files = sum(1 for row in results if row.ok)
    failed_files = len(results) - ok_files
    return MetroCountPrevalidationResponse(
        total_files=len(results),
        ok_files=ok_files,
        failed_files=failed_files,
        files=results,
    )


@router.post("/process/async", response_model=MetroCountProcessAcceptedResponse, status_code=202, include_in_schema=False)
@limiter.limit(_RL_PROCESS)
async def process_txt_file_async(
    request: Request,
    file: Annotated[UploadFile, File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountProcessAcceptedResponse:
    del request, file, project_ref, movement_dir_1, movement_dir_2, movement_override, db
    raise HTTPException(
        status_code=410,
        detail="Single-file async MetroCount upload removed. Use POST /api/metrocount/process/bulk/async instead.",
    )


@router.post("/process/bulk/async", response_model=MetroCountBulkProcessAcceptedResponse, status_code=202)
@limiter.limit(_RL_PROCESS)
async def process_txt_files_bulk_async(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountBulkProcessAcceptedResponse:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required")

    correlation_id = getattr(request.state, "correlation_id", "unknown")
    accepted: list[MetroCountBulkAcceptedFile] = []
    envelopes: list[AsyncJobEnvelope] = []

    for upload in files:
        file_name = upload.filename or ""
        if not file_name:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name="",
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Missing filename",
                )
            )
            continue
        if Path(file_name).suffix.lower() not in {".txt", ".prn"}:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Only .txt or .prn MetroCount files are supported",
                )
            )
            continue

        payload = await upload.read()
        if not payload:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Empty file",
                )
            )
            continue

        max_bytes = int(settings.upload_max_file_mb) * 1024 * 1024
        if len(payload) > max_bytes:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error=f"File exceeds max size of {settings.upload_max_file_mb} MB",
                )
            )
            continue

        if b"\x00" in payload:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Binary/corrupt TXT is not supported",
                )
            )
            continue

        try:
            payload.decode("utf-8")
        except UnicodeDecodeError:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="TXT must be UTF-8/ASCII readable",
                )
            )
            continue

        try:
            _validate_metrocount_payload_or_raise(file_name=file_name, payload=payload)
        except HTTPException as exc:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error=str(exc.detail),
                )
            )
            continue

        content_hash = hashlib.sha256(payload).hexdigest()
        encoded_payload = base64.b64encode(payload).decode("ascii")

        effective_project_ref = _effective_metrocount_project_ref(project_ref)

        idempotency_key = build_idempotency_key(
            AsyncJobType.METROCOUNT_PROCESS,
            {
                "filename": file_name,
                "project_ref": effective_project_ref,
                "movement_dir_1": movement_dir_1,
                "movement_dir_2": movement_dir_2,
                "movement_override": movement_override,
                "content_hash": content_hash,
            },
        )

        run = create_async_job(
            db,
            job_type=AsyncJobType.METROCOUNT_PROCESS,
            correlation_id=correlation_id,
            idempotency_key=idempotency_key,
            payload={
                "filename": file_name,
                "project_ref": effective_project_ref,
                "movement_dir_1": movement_dir_1,
                "movement_dir_2": movement_dir_2,
                "movement_override": movement_override,
                "content_hash": content_hash,
                "content_b64": encoded_payload,
                "file_size_bytes": len(payload),
                "created_by": getattr(request.state, "created_by", None),
            },
            project_ref=effective_project_ref,
            created_by=getattr(request.state, "created_by", None),
        )
        accepted.append(
            MetroCountBulkAcceptedFile(
                file_name=file_name,
                job_id=str(run.trans_id),
                status=AsyncJobStatus.QUEUED,
            )
        )
        envelopes.append(
            AsyncJobEnvelope(
                job_id=str(run.trans_id),
                job_type=AsyncJobType.METROCOUNT_PROCESS,
                correlation_id=correlation_id,
                idempotency_key=idempotency_key,
            )
        )

    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.exception("MetroCount async bulk job creation failed")
        raise HTTPException(status_code=500, detail=f"MetroCount async bulk job creation failed: {exc}") from exc

    for envelope in envelopes:
        try:
            publish_message(settings.queue_transaction, envelope.model_dump(mode="json"))
        except Exception as exc:
            logger.exception("MetroCount async bulk enqueue failed for %s", envelope.job_id)
            session = get_session_factory()()
            try:
                set_async_job_status(
                    session,
                    job_id=envelope.job_id,
                    status=AsyncJobStatus.FAILED,
                    error=f"Queue unavailable for async processing: {exc}",
                    error_stage="enqueue",
                    error_code="QUEUE_CONNECTION_ERROR",
                )
                session.commit()
            except Exception:
                session.rollback()
                logger.exception("MetroCount async bulk enqueue failure status update failed")
            finally:
                session.close()
            accepted_idx = next((i for i, row in enumerate(accepted) if row.job_id == envelope.job_id), None)
            if accepted_idx is not None:
                accepted[accepted_idx].status = AsyncJobStatus.FAILED
                accepted[accepted_idx].error = f"Queue unavailable for async processing: {exc}"

    queued = sum(1 for row in accepted if row.status == AsyncJobStatus.QUEUED)
    failed = sum(1 for row in accepted if row.status == AsyncJobStatus.FAILED)
    return MetroCountBulkProcessAcceptedResponse(
        total_files=len(files),
        queued_files=queued,
        failed_files=failed,
        queue=settings.queue_transaction,
        request_id=correlation_id,
        files=accepted,
    )