from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.ingest.file_roles import deliverable_extension_error

from app.config import get_settings
from app.db import get_db
from app.rate_limit import limiter
from app.deliverable.upload_jobs import DeliverableUploadWork, enqueue_deliverable_upload, get_deliverable_upload_job
from app.services import deliverable_store
from app.services.ad_identity import resolve_request_created_by
from app.services.unknown_template_email import (
    notify_unknown_template_job_rows,
    queue_unknown_template_notices,
)

router = APIRouter(prefix="/api/deliverable", tags=["deliverable"])
settings = get_settings()
logger = logging.getLogger(__name__)
_RL_UPLOAD = f"{settings.rate_limit_multipart_per_min}/minute"
_RL_READ = f"{settings.rate_limit_limits_per_min}/minute"
_MAX_FILES = 60
_MAX_FILE_BYTES = int(settings.upload_max_file_mb) * 1024 * 1024
_MAX_TOTAL_BYTES = int(settings.upload_max_total_mb) * 1024 * 1024


def _cid(request: Request) -> str:
    return getattr(request.state, "correlation_id", "unknown")


def _safe_header_filename(value: str, fallback: str = "asset.bin") -> str:
    cleaned = value.replace("\r", "").replace("\n", "").replace('"', "").strip()
    name = Path(cleaned).name
    return name or fallback


class DimDelivTypeItem(BaseModel):
    deliv_type_id: str
    deliv_type_name: str
    description: str | None = None


class DeliverableDimensionsResponse(BaseModel):
    deliv_types: list[DimDelivTypeItem] = Field(default_factory=list)
    interval_types: list[dict] = Field(default_factory=list)
    directions: list[dict] = Field(default_factory=list)
    bin_types: list[dict] = Field(default_factory=list)


class DeliverableUploadResult(BaseModel):
    ok: bool = True
    uploaded_filename: str
    size_bytes: int = 0
    manual_template_available: bool = False
    manual_template_download_path: str | None = None
    project_code: str | None = None
    deliv_type_name: str | None = None
    parsed_format: str | None = None
    extractor_id: str | None = None
    location_index: str | None = None
    loc_id: str | None = None
    movement_count: int | None = None
    ingest_id: str | None = None
    study_id: str | None = None
    fact_count: int | None = None
    etl_status: str | None = None
    etl_message: str | None = None
    file_role: str | None = None
    supplemental_id: str | None = None
    project_id: str | None = None
    content_type: str | None = None
    file_hash_sha256: str | None = None
    error: str | None = None


class DeliverableUploadResponse(BaseModel):
    registered: list[DeliverableUploadResult]
    request_id: str
    total_files: int = Field(0, ge=0)


class DeliverableUploadJobAccepted(BaseModel):
    job_id: str
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    request_id: str
    total_files: int = Field(0, ge=0)


class DeliverableUploadJobStatus(BaseModel):
    job_id: str
    status: Literal["queued", "running", "completed", "failed"]
    request_id: str
    total_files: int = Field(0, ge=0)
    files_done: int = Field(0, ge=0)
    registered: list[DeliverableUploadResult] | None = None
    error: str | None = None


class DeliverableDetectResult(BaseModel):
    ok: bool = True
    uploaded_filename: str
    size_bytes: int = 0
    manual_template_available: bool = False
    manual_template_download_path: str | None = None
    deliv_type_name: str | None = None
    interval_type_name: str | None = None
    interval_minutes: int | None = None
    direction_name: str | None = None
    parsed_format: str | None = None
    extractor_id: str | None = None
    confidence: float | None = None
    location_index: str | None = None
    movement_count: int | None = None
    row_count: int | None = None
    file_role: str | None = None
    detect_note: str | None = None
    file_hash_sha256: str | None = None
    existing_count: int = 0
    is_previously_uploaded: bool = False
    error: str | None = None


class DeliverableDetectResponse(BaseModel):
    files: list[DeliverableDetectResult]
    request_id: str
    total_files: int = Field(0, ge=0)


class DeliverableDuplicateCheckResult(BaseModel):
    ok: bool = True
    uploaded_filename: str
    size_bytes: int = 0
    file_hash_sha256: str | None = None
    existing_count: int = 0
    is_previously_uploaded: bool = False
    error: str | None = None


class DeliverableDuplicateCheckResponse(BaseModel):
    files: list[DeliverableDuplicateCheckResult]
    request_id: str
    total_files: int = Field(0, ge=0)


class DeliverableDuplicateHashItem(BaseModel):
    uploaded_filename: str
    file_hash_sha256: str = ""


class DeliverableDuplicateHashCheckRequest(BaseModel):
    items: list[DeliverableDuplicateHashItem] = Field(default_factory=list)


def _parse_fallback_flag(value: str) -> bool:
    text = (value or "").strip().lower()
    if text in ("1", "true", "yes", "on"):
        return True
    if text in ("0", "false", "no", "off"):
        return False
    return settings.deliverable_fallback_as_supporting_file


def _parse_optional_bool(value: str, *, default: bool) -> bool:
    text = (value or "").strip().lower()
    if text in ("1", "true", "yes", "on"):
        return True
    if text in ("0", "false", "no", "off"):
        return False
    return default


def _parse_worksheet_blacklist(value: str) -> list[str] | None:
    raw = (value or "").strip()
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(parsed, list):
        return None
    names = [str(item).strip() for item in parsed if str(item or "").strip()]
    return names


def _parse_file_overrides(raw: str) -> list[dict[str, str | None]]:
    per_file_overrides: list[dict[str, str | None]] = []
    text = (raw or "").strip()
    if not text:
        return per_file_overrides
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return per_file_overrides
    if not isinstance(parsed, list):
        return per_file_overrides
    for item in parsed:
        if not isinstance(item, dict):
            per_file_overrides.append({})
            continue
        per_file_overrides.append(
            {
                "deliv_type_name": str(item.get("deliv_type_name") or "").strip() or None,
                "project_code": str(item.get("project_code") or "").strip() or None,
                "location_id": str(item.get("location_id") or "").strip() or None,
                "movement_override": str(item.get("movement_override") or "").strip() or None,
                "extractor_id": str(item.get("extractor_id") or item.get("parser_id") or "").strip() or None,
                "store_as_asset": bool(item.get("store_as_asset")),
                "file_role": str(item.get("file_role") or "").strip() or None,
            }
        )
    return per_file_overrides


async def _read_upload_file(upload: UploadFile) -> tuple[str, bytes]:
    filename = (upload.filename or "").strip()
    if not filename:
        raise HTTPException(status_code=400, detail="Each upload must include a filename.")
    ext_error = deliverable_extension_error(filename)
    if ext_error:
        raise HTTPException(status_code=400, detail=ext_error)
    payload = await upload.read()
    if not payload:
        raise HTTPException(status_code=400, detail=f"{filename} is empty.")
    if len(payload) > _MAX_FILE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"{filename} exceeds per-file limit ({settings.upload_max_file_mb} MB).",
        )
    return filename, payload


@router.get("/dimensions", response_model=DeliverableDimensionsResponse)
@limiter.limit(_RL_READ)
def get_deliverable_dimensions(request: Request) -> DeliverableDimensionsResponse:
    """Return deliverable type labels for manual template / UI (no DB required)."""
    del request
    payload = deliverable_store.get_deliverable_dimensions(None)
    return DeliverableDimensionsResponse(**payload)


@router.get("/template")
@limiter.limit(_RL_READ)
def download_deliverable_template(
    request: Request,
    format: Literal["csv", "xlsx"] = Query("csv"),
    include_examples: bool = Query(True),
) -> Response:
    """Universal count template when no automated parser matches a deliverable upload."""
    del request
    from app.deliverable.manual_template_parse import (
        manual_template_csv_bytes,
        manual_template_xlsx_bytes,
        template_download_filename,
    )

    if format == "xlsx":
        body = manual_template_xlsx_bytes(include_examples=include_examples)
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        filename = template_download_filename(ext="xlsx")
    else:
        body = manual_template_csv_bytes(include_examples=include_examples)
        media = "text/csv; charset=utf-8"
        filename = template_download_filename(ext="csv")
    return Response(
        content=body,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/unparsed-attempt", status_code=204)
@limiter.limit(_RL_UPLOAD)
def log_unparsed_deliverable_attempt(
    request: Request,
    filenames: Annotated[str, Form()] = "",
    errors: Annotated[str, Form()] = "",
    db: Session = Depends(get_db),
) -> Response:
    """One failed fact per file that failed or matched no parser."""
    names, error_list = deliverable_store.parse_failed_deliverable_log_form(filenames, errors)
    notices: list[dict[str, str]] = []
    if names:
        notices = deliverable_store.log_failed_deliverable_files(
            db,
            filenames=names,
            errors=error_list,
            created_by=resolve_request_created_by(request),
        )
        queue_unknown_template_notices(db, notices)
        db.commit()
    notify_unknown_template_job_rows(notices)
    return Response(status_code=204)


@router.post("/detect", response_model=DeliverableDetectResponse)
@limiter.limit(_RL_UPLOAD)
async def detect_deliverable_files(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_code: Annotated[str, Form()] = "",
    location_id: Annotated[str, Form()] = "",
    extractor_hints: Annotated[str, Form()] = "",
    fallback_as_supporting_file: Annotated[str, Form()] = "",
) -> DeliverableDetectResponse:
    """Parse deliverable files and infer metadata for the upload queue."""
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")
    if len(files) > _MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Maximum {_MAX_FILES} files per request.")

    payloads: list[tuple[str, bytes]] = []
    total_bytes = 0
    for upload in files:
        filename, payload = await _read_upload_file(upload)
        total_bytes += len(payload)
        if total_bytes > _MAX_TOTAL_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Batch exceeds total upload limit ({settings.upload_max_total_mb} MB).",
            )
        payloads.append((filename, payload))

    project = project_code.strip() or None

    parsed_hints: list[str | list[str] | None] = []
    raw_hints = (extractor_hints or "").strip()
    if raw_hints:
        try:
            parsed = json.loads(raw_hints)
            if isinstance(parsed, list):
                for item in parsed:
                    if isinstance(item, list):
                        values = [str(part or "").strip() for part in item if str(part or "").strip()]
                        parsed_hints.append(values or None)
                    else:
                        text = str(item or "").strip()
                        parsed_hints.append(text or None)
        except json.JSONDecodeError:
            parsed_hints = []

    # No DB on detect — avoids hang when DB is slow; duplicate checks run at upload.
    def _run_detect() -> list[dict]:
        return deliverable_store.detect_deliverable_files(
            None,
            project_code=project,
            files=payloads,
            extractor_hints=parsed_hints or None,
            fallback_as_supporting_file=_parse_fallback_flag(fallback_as_supporting_file),
        )

    # Keep the event loop free — openpyxl/matching must not freeze the API worker.
    try:
        detected = await asyncio.to_thread(_run_detect)
    except Exception as exc:
        logger.exception("deliverable detect failed")
        raise HTTPException(status_code=500, detail="Could not detect file metadata.") from exc

    return DeliverableDetectResponse(
        files=[DeliverableDetectResult(**row) for row in detected],
        request_id=_cid(request),
        total_files=len(files),
    )


@router.post("/check-duplicates", response_model=DeliverableDuplicateCheckResponse)
@limiter.limit(_RL_UPLOAD)
async def check_deliverable_duplicates(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    db: Session = Depends(get_db),
) -> DeliverableDuplicateCheckResponse:
    """Check whether queued deliverable files already exist by content hash."""
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")
    if len(files) > _MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Maximum {_MAX_FILES} files per request.")

    payloads: list[tuple[str, bytes]] = []
    total_bytes = 0
    for upload in files:
        filename, payload = await _read_upload_file(upload)
        total_bytes += len(payload)
        if total_bytes > _MAX_TOTAL_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Batch exceeds total upload limit ({settings.upload_max_total_mb} MB).",
            )
        payloads.append((filename, payload))

    checked = deliverable_store.check_deliverable_duplicates(db, files=payloads)
    return DeliverableDuplicateCheckResponse(
        files=[DeliverableDuplicateCheckResult(**row) for row in checked],
        request_id=_cid(request),
        total_files=len(files),
    )


@router.post("/check-duplicates-by-hash", response_model=DeliverableDuplicateCheckResponse)
@limiter.limit(_RL_READ)
def check_deliverable_duplicates_by_hash(
    request: Request,
    payload: DeliverableDuplicateHashCheckRequest,
    db: Session = Depends(get_db),
) -> DeliverableDuplicateCheckResponse:
    """Check queued deliverable file hashes against dim_job_trans.payload.file_hash."""
    if not payload.items:
        raise HTTPException(status_code=400, detail="At least one file hash is required.")
    if len(payload.items) > _MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Maximum {_MAX_FILES} files per request.")

    checked = deliverable_store.check_deliverable_hashes(
        db,
        items=[item.model_dump() for item in payload.items],
    )
    return DeliverableDuplicateCheckResponse(
        files=[DeliverableDuplicateCheckResult(**row) for row in checked],
        request_id=_cid(request),
        total_files=len(payload.items),
    )


@router.get("/coverage")
@limiter.limit(_RL_READ)
def deliverable_coverage(request: Request) -> dict:
    """Debug: which catalog types have config plugins and which extensions are supported."""
    from app.ingest.coverage import coverage_report

    return coverage_report()


@router.get("/assets/{asset_id}")
@limiter.limit(_RL_READ)
def get_deliverable_asset(
    request: Request,
    asset_id: str,
    db: Session = Depends(get_db),
    disposition: Annotated[Literal["inline", "attachment"], Query()] = "inline",
) -> Response:
    """Download or view a stored deliverable asset (image/pdf/kmz/docx/…).

    Assets are tracked in tbl_deliv_assets, linked to the project (and, when
    known, the parent deliverable upload). Pass disposition=attachment to force
    a download instead of an inline (view-in-browser) response.
    """
    asset = deliverable_store.get_deliverable_asset(db, asset_id)
    mode = disposition
    filename = _safe_header_filename(asset.file_name or f"{asset_id}.bin")
    return Response(
        content=asset.file_data,
        media_type=asset.content_type or "application/octet-stream",
        headers={"Content-Disposition": f'{mode}; filename="{filename}"'},
    )


@router.post("/upload", response_model=DeliverableUploadResponse)
@limiter.limit(_RL_UPLOAD)
async def upload_deliverable_files(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_code: Annotated[str, Form()] = "",
    location_id: Annotated[str, Form()] = "",
    deliv_type_name: Annotated[str, Form()] = "",
    file_overrides: Annotated[str, Form()] = "",
    parent_trans_id: Annotated[str, Form()] = "",
    fallback_as_supporting_file: Annotated[str, Form()] = "",
    allow_duplicate_reingest: Annotated[str, Form()] = "",
    save_worksheet_embedded_images: Annotated[str, Form()] = "",
    embedded_image_worksheet_blacklist: Annotated[str, Form()] = "",
    db: Session = Depends(get_db),
) -> DeliverableUploadResponse:
    """Parse deliverable files and load into count-data star schema.

    Tabular files (CSV/XLSX/TXT/PRN) are parsed when a matching extractor exists;
    otherwise they are stored as supporting files. PDF, images, KMZ, DOCX, and other
    files are always stored in tbl_deliv_assets for the project.
    """
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")
    if len(files) > _MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Maximum {_MAX_FILES} files per request.")

    payloads: list[tuple[str, bytes]] = []
    total_bytes = 0
    for upload in files:
        filename, payload = await _read_upload_file(upload)
        total_bytes += len(payload)
        if total_bytes > _MAX_TOTAL_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Batch exceeds total upload limit ({settings.upload_max_total_mb} MB).",
            )
        payloads.append((filename, payload))

    per_file_overrides = _parse_file_overrides(file_overrides)

    created_by = resolve_request_created_by(request)
    try:
        registered = deliverable_store.plot_deliverable_files(
            db,
            project_code=project_code.strip() or None,
            location_index=location_id.strip() or None,
            files=payloads,
            created_by=created_by,
            request_id=_cid(request),
            deliv_type_name=deliv_type_name.strip() or None,
            file_overrides=per_file_overrides or None,
            parent_trans_id=parent_trans_id.strip() or None,
            fallback_as_supporting_file=_parse_fallback_flag(fallback_as_supporting_file),
            allow_duplicate_reingest=_parse_fallback_flag(allow_duplicate_reingest),
            save_worksheet_embedded_images=_parse_optional_bool(
                save_worksheet_embedded_images,
                default=settings.deliverable_save_worksheet_embedded_images,
            ),
            embedded_image_worksheet_blacklist=_parse_worksheet_blacklist(
                embedded_image_worksheet_blacklist
            ),
        )
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("deliverable upload failed")
        raise HTTPException(status_code=500, detail="Upload processing failed.") from exc
    return DeliverableUploadResponse(
        registered=[DeliverableUploadResult(**row) for row in registered],
        request_id=_cid(request),
        total_files=len(files),
    )


@router.post("/upload/async", response_model=DeliverableUploadJobAccepted, status_code=202)
@limiter.limit(_RL_UPLOAD)
async def upload_deliverable_files_async(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_code: Annotated[str, Form()] = "",
    location_id: Annotated[str, Form()] = "",
    deliv_type_name: Annotated[str, Form()] = "",
    file_overrides: Annotated[str, Form()] = "",
    parent_trans_id: Annotated[str, Form()] = "",
    fallback_as_supporting_file: Annotated[str, Form()] = "",
    allow_duplicate_reingest: Annotated[str, Form()] = "",
    save_worksheet_embedded_images: Annotated[str, Form()] = "",
    embedded_image_worksheet_blacklist: Annotated[str, Form()] = "",
) -> JSONResponse:
    """Accept deliverable files and parse/load in the background (no long HTTP wait)."""
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")
    if len(files) > _MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Maximum {_MAX_FILES} files per request.")

    payloads: list[tuple[str, bytes]] = []
    total_bytes = 0
    for upload in files:
        filename, payload = await _read_upload_file(upload)
        total_bytes += len(payload)
        if total_bytes > _MAX_TOTAL_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Batch exceeds total upload limit ({settings.upload_max_total_mb} MB).",
            )
        payloads.append((filename, payload))

    correlation_id = _cid(request)
    work = DeliverableUploadWork(
        payloads=payloads,
        project_code=project_code.strip() or None,
        location_index=location_id.strip() or None,
        created_by=resolve_request_created_by(request),
        request_id=correlation_id,
        deliv_type_name=deliv_type_name.strip() or None,
        file_overrides=_parse_file_overrides(file_overrides) or None,
        parent_trans_id=parent_trans_id.strip() or None,
        fallback_as_supporting_file=_parse_fallback_flag(fallback_as_supporting_file),
        allow_duplicate_reingest=_parse_fallback_flag(allow_duplicate_reingest),
        save_worksheet_embedded_images=_parse_optional_bool(
            save_worksheet_embedded_images,
            default=settings.deliverable_save_worksheet_embedded_images,
        ),
        embedded_image_worksheet_blacklist=_parse_worksheet_blacklist(embedded_image_worksheet_blacklist),
    )
    record = await enqueue_deliverable_upload(work)
    body = DeliverableUploadJobAccepted(
        job_id=record.job_id,
        status=record.status,
        request_id=correlation_id,
        total_files=record.total_files,
    )
    return JSONResponse(status_code=202, content=body.model_dump())


@router.get("/upload/jobs/{job_id}", response_model=DeliverableUploadJobStatus)
@limiter.limit(_RL_READ)
async def get_deliverable_upload_job_status(request: Request, job_id: str) -> DeliverableUploadJobStatus:
    del request
    record = await get_deliverable_upload_job(job_id.strip())
    if record is None:
        raise HTTPException(status_code=404, detail="Upload job not found or expired.")
    registered = None
    if record.registered is not None:
        registered = [DeliverableUploadResult(**row) for row in record.registered]
    return DeliverableUploadJobStatus(
        job_id=record.job_id,
        status=record.status,
        request_id=record.request_id,
        total_files=record.total_files,
        files_done=record.files_done,
        registered=registered,
        error=record.error,
    )
