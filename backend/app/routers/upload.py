from __future__ import annotations

import json
import logging
import mimetypes
import time
from typing import Annotated, Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import get_settings
from app.rate_limit import limiter
from app.services.gcs_client import create_resumable_upload_session_url, ensure_bucket_exists, upload_blob
from app.services.upload_paths import blob_name_for_upload, unsafe_relative_path

router = APIRouter(prefix="/api/upload", tags=["upload"])
settings = get_settings()
logger = logging.getLogger(__name__)

_RL_LIMITS = f"{settings.rate_limit_limits_per_min}/minute"
_RL_RESUMABLE_INIT = f"{settings.rate_limit_resumable_init_per_min}/minute"
_RL_MULTIPART = f"{settings.rate_limit_multipart_per_min}/minute"


def _max_file_bytes() -> int:
    return int(settings.upload_max_file_mb) * 1024 * 1024


def _max_total_bytes() -> int:
    return int(settings.upload_max_total_mb) * 1024 * 1024


def _cid(request: Request) -> str:
    return getattr(request.state, "correlation_id", "unknown")


def _err(status: int, code: str, message: str, request: Request) -> HTTPException:
    return HTTPException(
        status_code=status,
        detail={"error": code, "message": message, "request_id": _cid(request)},
    )


def _log_event(request: Request, event: str, **fields: Any) -> None:
    payload = {"event": event, "request_id": _cid(request), **fields}
    logger.info("%s", json.dumps(payload, default=str))


class UploadResult(BaseModel):
    filename: str
    gcs_path: str
    size_bytes: int


class UploadResponse(BaseModel):
    uploaded: list[UploadResult]
    skipped: list[str]
    errors: list[str]
    total_files: int
    bucket: str


class UploadLimitsResponse(BaseModel):
    max_file_mb: int
    max_total_mb: int
    max_concurrent_resumable: int
    bucket: str


class ResumableInitBody(BaseModel):
    destination_prefix: str = Field("", description="GCS prefix without leading/trailing slashes")
    object_name: str = Field(..., description="Path relative to prefix (same as multipart filename)")
    content_type: str = "application/octet-stream"
    size_bytes: int = Field(..., ge=1)
    upload_origin: str | None = Field(None, description="Browser origin for GCS CORS, e.g. https://app.example.com")


class ResumableInitResponse(BaseModel):
    upload_url: str
    bucket: str
    object_name: str
    gcs_uri: str
    max_file_bytes: int
    request_id: str


@router.get("/limits", response_model=UploadLimitsResponse)
@limiter.limit(_RL_LIMITS)
async def upload_limits(request: Request) -> UploadLimitsResponse:
    return UploadLimitsResponse(
        max_file_mb=int(settings.upload_max_file_mb),
        max_total_mb=int(settings.upload_max_total_mb),
        max_concurrent_resumable=int(settings.upload_max_concurrent_resumable),
        bucket=settings.gcs_bucket_name,
    )


@router.post("/resumable/init", response_model=ResumableInitResponse)
@limiter.limit(_RL_RESUMABLE_INIT)
async def init_resumable_upload(request: Request, body: ResumableInitBody) -> ResumableInitResponse:
    t0 = time.perf_counter()
    bucket_name = settings.gcs_bucket_name
    ensure_bucket_exists(bucket_name)

    prefix = body.destination_prefix.strip().strip("/")
    if prefix and unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    name = body.object_name or ""
    if unsafe_relative_path(name):
        raise _err(400, "INVALID_OBJECT_NAME", "Invalid object path.", request)

    if body.size_bytes > _max_file_bytes():
        raise _err(
            400,
            "FILE_TOO_LARGE",
            f"File exceeds max size of {settings.upload_max_file_mb} MB.",
            request,
        )

    blob_name = blob_name_for_upload(prefix, name)
    if unsafe_relative_path(blob_name):
        raise _err(400, "INVALID_BLOB_NAME", "Invalid resulting object name.", request)

    try:
        upload_url = create_resumable_upload_session_url(
            bucket_name,
            blob_name,
            content_type=body.content_type or "application/octet-stream",
            size=body.size_bytes,
            origin=body.upload_origin,
        )
    except Exception as exc:
        _log_event(
            request,
            "resumable_init_failed",
            blob=blob_name,
            error=type(exc).__name__,
            detail=str(exc),
        )
        raise _err(502, "GCS_SESSION_FAILED", "Could not start resumable upload with GCS.", request) from exc

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    _log_event(
        request,
        "resumable_init_ok",
        blob=blob_name,
        size_bytes=body.size_bytes,
        duration_ms=elapsed_ms,
    )

    return ResumableInitResponse(
        upload_url=upload_url,
        bucket=bucket_name,
        object_name=name,
        gcs_uri=f"gs://{bucket_name}/{blob_name}",
        max_file_bytes=_max_file_bytes(),
        request_id=_cid(request),
    )


@router.post("", response_model=UploadResponse)
@limiter.limit(_RL_MULTIPART)
async def upload_files(
    request: Request,
    files: Annotated[list[UploadFile], File(description="All files from the selected folder (paths = relative paths)")],
    destination_prefix: Annotated[str, Form(description="GCS prefix / subfolder path")] = "",
) -> UploadResponse:
    """
    Upload every file from a folder selection to GCS (multipart; legacy / small batches).

    Prefer browser resumable uploads via POST /upload/resumable/init for large folders.
    """
    t0 = time.perf_counter()
    if not files:
        raise _err(400, "NO_FILES", "No files provided.", request)

    bucket_name = settings.gcs_bucket_name
    ensure_bucket_exists(bucket_name)

    prefix = destination_prefix.strip().strip("/")
    if prefix and unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    total_bytes = 0
    uploaded: list[UploadResult] = []
    skipped: list[str] = []
    errors: list[str] = []

    for file in files:
        name = file.filename or "unknown"

        if unsafe_relative_path(name):
            skipped.append(f"{name}: invalid path (no .. or absolute paths)")
            continue

        try:
            data = await file.read()
            total_bytes += len(data)

            if total_bytes > _max_total_bytes():
                skipped.append(f"{name}: batch exceeds total upload limit ({settings.upload_max_total_mb} MB)")
                continue

            if len(data) > _max_file_bytes():
                skipped.append(f"{name}: exceeds {settings.upload_max_file_mb} MB limit")
                continue

            rel_path = name.lstrip("/").replace("\\", "/")
            blob_name = blob_name_for_upload(prefix, rel_path)

            guessed, _encoding = mimetypes.guess_type(name)
            content_type = guessed or "application/octet-stream"
            gcs_uri = upload_blob(bucket_name, blob_name, data, content_type)

            uploaded.append(
                UploadResult(
                    filename=name,
                    gcs_path=gcs_uri,
                    size_bytes=len(data),
                )
            )
            _log_event(
                request,
                "multipart_upload_ok",
                filename=name,
                bytes=len(data),
                gcs_uri=gcs_uri,
            )

        except Exception as exc:
            logger.exception("multipart upload failed")
            errors.append(f"{name}: {type(exc).__name__}: {exc}")
            _log_event(
                request,
                "multipart_upload_error",
                filename=name,
                error=type(exc).__name__,
                detail=str(exc),
            )

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    _log_event(
        request,
        "multipart_batch_done",
        uploaded=len(uploaded),
        skipped=len(skipped),
        errors=len(errors),
        total_files=len(files),
        duration_ms=elapsed_ms,
    )

    return UploadResponse(
        uploaded=uploaded,
        skipped=skipped,
        errors=errors,
        total_files=len(files),
        bucket=bucket_name,
    )
