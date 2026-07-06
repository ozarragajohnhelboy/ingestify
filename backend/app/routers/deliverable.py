from __future__ import annotations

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
_MAX_FILES = 60
_MAX_FILE_BYTES = int(settings.upload_max_file_mb) * 1024 * 1024
_MAX_TOTAL_BYTES = int(settings.upload_max_total_mb) * 1024 * 1024


def _cid(request: Request) -> str:
    return getattr(request.state, "correlation_id", "unknown")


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


@router.post("/upload", response_model=DeliverableUploadResponse)
@limiter.limit(_RL_UPLOAD)
async def upload_deliverable_files(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_code: Annotated[str, Form()] = "",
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
    )
    return DeliverableUploadResponse(
        registered=[DeliverableUploadResult(**row) for row in registered],
        request_id=_cid(request),
        total_files=len(files),
    )
