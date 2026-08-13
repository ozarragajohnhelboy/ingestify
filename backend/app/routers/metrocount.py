from __future__ import annotations

import logging
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.metrocount.mc_parse import (
    mc_volume_requires_direction_choice,
    MC_DIM_JOB_TRANS_SOURCES,
    parse_mc_txt_file,
    validate_mc_preupload_file,
    validate_mc_filename,
)
from app.rate_limit import limiter
from app.services import job_trans_store
from app.services.ad_identity import resolve_request_created_by
from app.text_chars import validate_text_upload_bytes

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


from app.metrocount.mc_project import effective_metrocount_project_ref as _effective_metrocount_project_ref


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
    raw_text: str | None = None
    error: str | None = None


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


class MetroCountBulkProcessResponse(BaseModel):
    total_files: int
    processed_files: int
    total_inserted: int
    files: list[MetroCountProcessResponse]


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


def _rejected_file_row(file_name: str, error: str) -> dict[str, Any]:
    return {
        "kind": "volume",
        "source_file": file_name,
        "site_name": Path(file_name).stem if file_name else "",
        "row_count": 0,
        "meta": {},
        "rows": [],
        "db_saved": False,
        "duplicate_skipped": False,
        "inserted_count": 0,
        "error": error,
    }


async def _read_metrocount_upload(upload: UploadFile) -> tuple[str, bytes] | dict[str, Any]:
    file_name = upload.filename or ""
    if not file_name:
        return _rejected_file_row("", "Missing filename")
    if Path(file_name).suffix.lower() not in {".txt", ".prn"}:
        return _rejected_file_row(file_name, "Only .txt or .prn MetroCount files are supported")

    payload = await upload.read()
    if not payload:
        return _rejected_file_row(file_name, "Empty file")

    max_bytes = int(settings.upload_max_file_mb) * 1024 * 1024
    if len(payload) > max_bytes:
        return _rejected_file_row(file_name, f"File exceeds max size of {settings.upload_max_file_mb} MB")

    if b"\x00" in payload:
        return _rejected_file_row(file_name, "Binary/corrupt TXT is not supported")

    try:
        validate_text_upload_bytes(payload)
    except UnicodeDecodeError:
        return _rejected_file_row(file_name, "TXT must be UTF-8/ASCII readable")
    except ValueError as exc:
        return _rejected_file_row(file_name, str(exc))

    try:
        _validate_metrocount_payload_or_raise(file_name=file_name, payload=payload)
    except HTTPException as exc:
        return _rejected_file_row(file_name, str(exc.detail))

    return file_name, payload


@router.post("/process/bulk", response_model=MetroCountBulkProcessResponse)
@limiter.limit(_RL_PROCESS)
async def process_txt_files_bulk(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    force_new_version: Annotated[bool, Form()] = False,
) -> MetroCountBulkProcessResponse:
    """Process many MetroCount TXT files in one sync request (ingestify InsertPubSub)."""
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required")

    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"MetroCount ingest unavailable: {startup_error}")

    rejected: list[dict[str, Any]] = []
    payloads: list[tuple[str, bytes]] = []
    for upload in files:
        outcome = await _read_metrocount_upload(upload)
        if isinstance(outcome, dict):
            rejected.append(outcome)
            continue
        payloads.append(outcome)

    correlation_id = getattr(request.state, "correlation_id", "unknown")
    created_by = resolve_request_created_by(request)
    runtime = getattr(request.app.state, "ingestify_runtime", None)

    processed_rows: list[dict[str, Any]] = list(rejected)
    if payloads:
        from app.metrocount.ingestify.jobs import process_metrocount_bulk_async

        outcome = await process_metrocount_bulk_async(
            files=payloads,
            project_ref=project_ref,
            movement_dir_1=movement_dir_1,
            movement_dir_2=movement_dir_2,
            movement_override=movement_override,
            created_by=created_by,
            request_id=correlation_id,
            runtime=runtime,
            force_new_version=force_new_version,
        )
        processed_rows.extend(outcome.get("files") or [])

    processed_files = sum(
        1 for row in processed_rows if row.get("db_saved") or row.get("duplicate_skipped")
    )
    total_inserted = sum(int(row.get("inserted_count") or 0) for row in processed_rows)
    return MetroCountBulkProcessResponse(
        total_files=len(processed_rows),
        processed_files=processed_files,
        total_inserted=total_inserted,
        files=[MetroCountProcessResponse(**row) for row in processed_rows],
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
