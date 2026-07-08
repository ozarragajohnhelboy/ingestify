from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.rate_limit import limiter
from app.services import deliverable_store

router = APIRouter(prefix="/api/deliverable", tags=["deliverable"])
settings = get_settings()
_RL_UPLOAD = f"{settings.rate_limit_multipart_per_min}/minute"
_RL_READ = f"{settings.rate_limit_limits_per_min}/minute"
_MAX_FILES = 60
_MAX_FILE_BYTES = int(settings.upload_max_file_mb) * 1024 * 1024
_MAX_TOTAL_BYTES = int(settings.upload_max_total_mb) * 1024 * 1024


def _cid(request: Request) -> str:
    return getattr(request.state, "correlation_id", "unknown")


class DimDelivTypeItem(BaseModel):
    deliv_type_id: int
    deliv_type_name: str
    description: str | None = None


class DimDelivIntervalTypeItem(BaseModel):
    interval_type_id: int
    interval_type_name: str


class DimDelivDirectionItem(BaseModel):
    direction_id: int
    direction_name: str
    description: str | None = None


class DimDelivBinTypeItem(BaseModel):
    bin_type_id: int
    bin_category: str
    bin_name: str
    description: str | None = None


class DeliverableDimensionsResponse(BaseModel):
    deliv_types: list[DimDelivTypeItem]
    interval_types: list[DimDelivIntervalTypeItem]
    directions: list[DimDelivDirectionItem]
    bin_types: list[DimDelivBinTypeItem]


class DeliverableUploadResult(BaseModel):
    ok: bool = True
    deliv_id: str | None = None
    uploaded_filename: str
    size_bytes: int = 0
    project_code: str | None = None
    deliv_type_name: str | None = None
    parsed_format: str | None = None
    location_index: str | None = None
    movement_count: int | None = None
    error: str | None = None


class DeliverableUploadResponse(BaseModel):
    registered: list[DeliverableUploadResult]
    request_id: str
    total_files: int = Field(0, ge=0)


class DeliverableDetectResult(BaseModel):
    ok: bool = True
    uploaded_filename: str
    size_bytes: int = 0
    deliv_type_id: int | None = None
    deliv_type_name: str | None = None
    interval_type_id: int | None = None
    interval_type_name: str | None = None
    bin_type_id: int | None = None
    bin_type_label: str | None = None
    direction_id: int | None = None
    direction_name: str | None = None
    parsed_format: str | None = None
    location_index: str | None = None
    movement_count: int | None = None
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


async def _read_upload_file(upload: UploadFile) -> tuple[str, bytes]:
    filename = (upload.filename or "").strip()
    if not filename:
        raise HTTPException(status_code=400, detail="Each upload must include a filename.")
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
def get_deliverable_dimensions(
    request: Request,
    db: Session = Depends(get_db),
) -> DeliverableDimensionsResponse:
    """Return lookup values for tbl_deliverable dimension tables."""
    payload = deliverable_store.get_deliverable_dimensions(db)
    return DeliverableDimensionsResponse(**payload)


def _parse_file_dimension_overrides(raw: str) -> list[dict[str, str]] | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="file_dimensions must be valid JSON.") from exc
    if not isinstance(parsed, list):
        raise HTTPException(status_code=400, detail="file_dimensions must be a JSON array.")
    overrides: list[dict[str, str]] = []
    for index, item in enumerate(parsed):
        if not isinstance(item, dict):
            raise HTTPException(
                status_code=400,
                detail=f"file_dimensions[{index}] must be an object.",
            )
        overrides.append(
            {
                key: str(item.get(key) or "")
                for key in ("deliv_type_id", "interval_type_id", "bin_type_id", "direction_id")
            }
        )
    return overrides


@router.post("/detect", response_model=DeliverableDetectResponse)
@limiter.limit(_RL_UPLOAD)
async def detect_deliverable_files(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_code: Annotated[str, Form()] = "",
    db: Session = Depends(get_db),
) -> DeliverableDetectResponse:
    """Parse deliverable files and infer dimension values for the upload queue."""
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

    detected = deliverable_store.detect_deliverable_files(
        db,
        project_code=project_code.strip() or None,
        files=payloads,
    )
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
    """Check queued deliverable file hashes against previously uploaded content."""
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


@router.post("/upload", response_model=DeliverableUploadResponse)
@limiter.limit(_RL_UPLOAD)
async def upload_deliverable_files(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_code: Annotated[str, Form()] = "",
    deliv_type_id: Annotated[str, Form()] = "",
    interval_type_id: Annotated[str, Form()] = "",
    bin_type_id: Annotated[str, Form()] = "",
    direction_id: Annotated[str, Form()] = "",
    file_dimensions: Annotated[str, Form()] = "",
    db: Session = Depends(get_db),
) -> DeliverableUploadResponse:
    """Parse deliverable files and plot rows into tbl_deliverable (no GCS storage)."""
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

    created_by = getattr(request.state, "created_by", None)
    registered = deliverable_store.plot_deliverable_files(
        db,
        project_code=project_code.strip() or None,
        files=payloads,
        created_by=created_by,
        request_id=_cid(request),
        deliv_type_id=deliv_type_id,
        interval_type_id=interval_type_id,
        bin_type_id=bin_type_id,
        direction_id=direction_id,
        file_dimension_overrides=_parse_file_dimension_overrides(file_dimensions),
    )
    return DeliverableUploadResponse(
        registered=[DeliverableUploadResult(**row) for row in registered],
        request_id=_cid(request),
        total_files=len(files),
    )
