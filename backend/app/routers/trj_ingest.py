from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from google.api_core.exceptions import NotFound
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db, get_session_factory
from app.rate_limit import limiter
from app.config import get_settings
from app.services.async_contracts import AsyncJobAcceptedResponse, AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.async_jobs import (
    build_idempotency_key,
    create_async_job,
    find_async_job_by_idempotency_key,
    request_async_job_abandon_for_retry,
    set_async_job_status,
)
from app.services.gcs_client import get_gcs_client
from app.services.rabbitmq_client import publish_message
from app.trj.trj_parse import validate_trj_payload_schema
from app.trj.trj_validate import validate_latest_trj_job_trans
from app.trj.trj_export import (
    build_trj_class_report,
    build_trj_speed_report,
    build_trj_volume_report,
)
from app.trj.trj_jobs import (
    build_trj_source_prefix,
    find_trj_blobs,
    load_trj_payload_from_blob,
    no_trj_files_message,
    trj_blobs_exist,
)
from app.trj.ingestify.jobs import ingest_trj_files_async

router = APIRouter(prefix="/api/trj-ingest", tags=["trj-ingest"])
logger = logging.getLogger(__name__)

settings = get_settings()
_RL_TRJ_INGEST = f"{settings.rate_limit_multipart_per_min}/minute"

"""
Description: Request body model for the TRJ ingest endpoint.

    This defines the required values that the frontend must send when
    requesting TRJ files to be ingested into the database.

Input:
    project_id: The project ID entered by the user.
    location_id: The location/custom ID entered by the user.
    source_prefix: Optional custom GCS source prefix. If not provided,
    the backend will build the source prefix automatically.

Output: A validated request object used by the TRJ ingest endpoint.
"""
class TrjIngestRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    source_prefix: str | None = None
    source_prefixes: list[str] | None = None
    # Set by an explicit client retry: abandon any in-flight run that shares this
    # idempotency key and start a brand new transaction from zero, rather than
    # resuming the existing one.
    force_new: bool = False

"""
Description: Response model returned by the TRJ ingest endpoint.
    This defines the final response sent back to the frontend after
    TRJ ingestion finishes, fails validation, or skips duplicate files.

Input:
    success: Whether the ingestion request completed successfully.
    project_id: The project ID used for ingestion.
    location_id: The location/custom ID used for ingestion.
    bucket: The GCS bucket where the TRJ files were found.
    source_prefix: The GCS prefix searched for TRJ files.
    trj_file_count: Number of new TRJ files ingested.
    trajectory_count: Number of trajectory rows processed.
    ingested_objects: List of GCS object names that were ingested.
    skipped_file_count: Number of TRJ files skipped because they were already processed.
    skipped_objects: List of skipped GCS object names.
    total_detected_trj_file_count: Total TRJ files found under the source prefix.
    run_id: Database ID of the TRJ ingest run.
    run_trans_id: Transaction ID of the TRJ ingest run.
    message: Human-readable result message.

Output: A structured API response returned to the frontend.
"""
class TrjIngestResponse(BaseModel):
    success: bool
    project_id: str
    location_id: str
    bucket: str
    source_prefix: str
    trj_file_count: int
    trajectory_count: int
    ingested_objects: list[str]
    skipped_file_count: int = 0
    skipped_objects: list[str] = Field(default_factory=list)
    total_detected_trj_file_count: int = 0
    run_id: str
    run_trans_id: str
    timings: dict[str, int] | None = None
    message: str


class TrjFolderCount(BaseModel):
    folder: str
    trj_file_count: int


class TrjInvalidFile(BaseModel):
    file_name: str
    object_name: str
    reason: str


class TrjDetectResponse(BaseModel):
    project_id: str
    location_id: str
    bucket: str
    source_prefix: str
    trj_file_count: int
    total_detected_trj_file_count: int
    folder_counts: list[TrjFolderCount] = Field(default_factory=list)
    invalid_trj_files: list[TrjInvalidFile] = Field(default_factory=list)
    message: str


class TrjConnectivityResponse(BaseModel):
    ok: bool
    bucket: str
    message: str


class TrjValidateJobTransRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    run_trans_id: str | None = None


class TrjExportRequest(BaseModel):
    project_id: str = ""
    location_id: str = ""
    run_trans_id: str | None = None
    kind: str = "volume"


class TrjValidationIssueItem(BaseModel):
    interval: str | None = None
    file_name: str | None = None
    count: str | None = None
    expected: str | None = None
    actual: str | None = None
    detail: str | None = None


class TrjValidationFileIssues(BaseModel):
    empty_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    null_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    null_movements: list[TrjValidationIssueItem] = Field(default_factory=list)
    null_count_values: list[TrjValidationIssueItem] = Field(default_factory=list)
    unexpected_count_values: list[TrjValidationIssueItem] = Field(default_factory=list)
    invalid_type_codes: list[TrjValidationIssueItem] = Field(default_factory=list)
    missing_entry_exit: list[TrjValidationIssueItem] = Field(default_factory=list)
    row_count_mismatches: list[TrjValidationIssueItem] = Field(default_factory=list)


class TrjValidationRunIssues(BaseModel):
    missing_latest_run: list[TrjValidationIssueItem] = Field(default_factory=list)
    missing_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    db_missing_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    files_without_capture_time: list[TrjValidationIssueItem] = Field(default_factory=list)


class TrjAnalyticsRow(BaseModel):
    interval_start: Any | None = None
    movement: str | None = None
    entry_name: str | None = None
    exit_name: str | None = None
    types: list[Any] = Field(default_factory=list)
    count_value: int = 0
    speed_value: float | None = None


class TrjValidateJobTransFileResult(BaseModel):
    object_name: str
    file_name: str
    trans_id: str
    capture_interval: str | None = None
    row_count: int = 0
    rows: list[TrjAnalyticsRow] = Field(default_factory=list)
    ok: bool
    issues: TrjValidationFileIssues = Field(default_factory=TrjValidationFileIssues)
    issue_counts: dict[str, int] = Field(default_factory=dict)


class TrjValidateJobTransResponse(BaseModel):
    ok: bool
    project_code: str
    location_id: str
    run_trans_id: str | None = None
    run_created_at: Any | None = None
    files_checked: int
    files_with_issues: int
    total_issues: int
    run_issues: TrjValidationRunIssues = Field(default_factory=TrjValidationRunIssues)
    results: list[TrjValidateJobTransFileResult] = Field(default_factory=list)


def _trj_folder_counts(*, source_prefix: str, blobs: list) -> list[TrjFolderCount]:
    prefix = str(source_prefix or "").strip().replace("\\", "/").strip("/")
    selected_folder = Path(prefix).name if prefix else "selected folder"
    if prefix:
        prefix = f"{prefix}/"

    counts: dict[str, int] = {}
    for blob in blobs:
        name = str(getattr(blob, "name", "") or "")
        if prefix and not name.startswith(prefix):
            continue
        relative_name = name[len(prefix) :] if prefix else name
        parts = [part for part in relative_name.split("/") if part]
        folder = parts[0].strip() if len(parts) >= 2 else selected_folder
        counts[folder] = counts.get(folder, 0) + 1

    if not counts:
        return []

    return [
        TrjFolderCount(folder=folder, trj_file_count=counts[folder])
        for folder in sorted(counts)
    ]


def _detect_trj_child_folders(*, source_prefix: str) -> list[str]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    prefix = str(source_prefix or "").strip().replace("\\", "/").strip("/")
    if prefix:
        prefix = f"{prefix}/"

    client = get_gcs_client()
    list_kwargs = {
        "prefix": prefix,
        "delimiter": "/",
        "max_results": 2000,
    }
    try:
        try:
            iterator = client.list_blobs(bucket_name, include_trailing_delimiter=True, **list_kwargs)
        except TypeError:
            iterator = client.list_blobs(bucket_name, **list_kwargs)
        direct_objects = list(iterator)
    except NotFound:
        return []

    folders: set[str] = set()
    for child_prefix in iterator.prefixes or []:
        child = str(child_prefix)
        if not child.startswith(prefix):
            continue
        first_segment = child[len(prefix) :].strip("/").split("/")[0]
        if first_segment:
            folders.add(first_segment)

    for blob in direct_objects:
        name = str(getattr(blob, "name", "") or "")
        if not name.startswith(prefix):
            continue
        parts = [part for part in name[len(prefix) :].split("/") if part]
        if len(parts) >= 2:
            folders.add(parts[0])

    try:
        recursive_blobs = client.list_blobs(bucket_name, prefix=prefix, max_results=5000)
    except NotFound:
        recursive_blobs = []

    for blob in recursive_blobs:
        name = str(getattr(blob, "name", "") or "")
        if not name.startswith(prefix):
            continue
        parts = [part for part in name[len(prefix) :].split("/") if part]
        if len(parts) >= 2:
            folders.add(parts[0])

    return sorted(folders)


def _validate_trj_blobs_for_detection(
    blobs: list[Any],
    *,
    decode_payloads: bool = True,
) -> tuple[list[Any], list[TrjInvalidFile]]:
    valid_blobs: list[Any] = []
    invalid_files: list[TrjInvalidFile] = []

    for blob in blobs:
        object_name = str(getattr(blob, "name", "") or "")
        file_name = Path(object_name).name or object_name
        size_value = getattr(blob, "size", None)
        try:
            if size_value is not None and int(size_value or 0) == 0:
                raise ValueError("empty TRJ file")
            if decode_payloads:
                payload = load_trj_payload_from_blob(blob, object_name)
                validate_trj_payload_schema(payload)
            valid_blobs.append(blob)
        except Exception as exc:
            reason = (
                "empty TRJ file"
                if size_value is not None and int(size_value or 0) == 0
                else str(exc) or "cannot decode TRJ payload"
            )
            invalid_files.append(
                TrjInvalidFile(
                    file_name=file_name,
                    object_name=object_name,
                    reason=reason,
                )
            )

    return valid_blobs, invalid_files


def _invalid_trj_message(invalid_files: list[TrjInvalidFile]) -> str:
    count = len(invalid_files)
    return f"{count} invalid TRJ file{'s' if count != 1 else ''} found."


@router.post("/validate-job-trans", response_model=TrjValidateJobTransResponse)
@limiter.limit(_RL_TRJ_INGEST)
def validate_trj_job_trans_endpoint(
    request: Request,
    body: TrjValidateJobTransRequest,
) -> TrjValidateJobTransResponse:
    project_id = str(body.project_id or "").strip()
    location_id = str(body.location_id or "").strip()
    if not project_id:
        raise HTTPException(status_code=400, detail="Project ID is required.")
    if not location_id:
        raise HTTPException(status_code=400, detail="Location / Custom ID is required.")

    try:
        payload = validate_latest_trj_job_trans(
            project_code=project_id,
            location_id=location_id,
            run_trans_id=body.run_trans_id,
        )
    except Exception as exc:
        logger.exception("TRJ DB validation failed")
        raise HTTPException(status_code=500, detail=f"TRJ DB validation failed: {exc}") from exc

    return TrjValidateJobTransResponse(**payload)


@router.get("/connectivity", response_model=TrjConnectivityResponse)
def check_trj_connectivity() -> TrjConnectivityResponse:
    bucket_name = settings.gcs_bucket_name
    try:
        client = get_gcs_client()
        try:
            iterator = client.list_blobs(bucket_name, max_results=1, timeout=2)
        except TypeError:
            iterator = client.list_blobs(bucket_name, max_results=1)
        next(iter(iterator), None)
    except Exception as exc:
        # The client's connectivity probe only needs to know the backend is
        # reachable (i.e. the user's connection is back). Storage being down is a
        # separate condition reported in the body with a 200 — returning 503 here
        # would keep Retry disabled even when the user's internet is fine.
        return TrjConnectivityResponse(
            ok=False,
            bucket=bucket_name,
            message=f"TRJ storage is not reachable: {exc}",
        )
    return TrjConnectivityResponse(ok=True, bucket=bucket_name, message="TRJ storage is reachable.")


_EXPORT_BUILDERS = {
    "volume": build_trj_volume_report,
    "class": build_trj_class_report,
    "speed": build_trj_speed_report,
}


@router.post("/export")
@limiter.limit(_RL_TRJ_INGEST)
def export_trj_endpoint(request: Request, body: TrjExportRequest) -> Response:
    """Stream an ALG-style report of the latest TRJ ingest run (kind: volume | class | speed)."""
    kind = str(body.kind or "volume").strip().lower()
    builder = _EXPORT_BUILDERS.get(kind)
    if builder is None:
        raise HTTPException(status_code=400, detail=f"Export kind '{kind}' is not supported yet.")

    try:
        filename, content, media_type = builder(
            project_code=str(body.project_id or "").strip(),
            location_id=str(body.location_id or "").strip(),
            run_trans_id=body.run_trans_id,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("TRJ %s export failed", kind)
        raise HTTPException(status_code=500, detail=f"TRJ {kind} export failed: {exc}") from exc

    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(len(content)),
            "Access-Control-Expose-Headers": "Content-Disposition, Content-Length",
        },
    )

"""
Description: API endpoint used to ingest TRJ files into the database.
    This endpoint:
    1. Receives the project ID and location/custom ID from the frontend.
    2. Optionally receives a custom GCS source prefix.
    3. Calls ingest_trj_files_to_database() to process the TRJ files.
    4. Commits the database transaction if successful.
    5. Rolls back the database transaction if an error occurs.
    6. Returns a structured response to the frontend.

Input:
    request: FastAPI request object required by the rate limiter.
    body: Validated request body containing project_id, location_id, and optional source_prefix.
    db: Active database session injected by FastAPI.

Output:
    TrjIngestResponse containing the ingestion result, counts, skipped files, run IDs, and message.
    Raises:
        HTTPException 404:
            When no TRJ files are found under the source prefix.

        HTTPException 400:
            When required values like project_id or location_id are invalid.

        HTTPException 500:
            When an unexpected error happens during TRJ ingestion.
"""
@router.post("", response_model=TrjIngestResponse)
@limiter.limit(_RL_TRJ_INGEST)
async def ingest_trj_endpoint(
    request: Request,
    body: TrjIngestRequest,
    db: Session = Depends(get_db),
) -> TrjIngestResponse:
    del db
    logger.info(
        "TRJ ingest requested: project_id=%s location_id=%s source_prefix=%s",
        body.project_id,
        body.location_id,
        body.source_prefix,
    )

    try:
        startup_error = getattr(request.app.state, "ingestify_startup_error", None)
        if startup_error:
            raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")
        runtime = getattr(request.app.state, "ingestify_runtime", None)
        result = await ingest_trj_files_async(
            project_id=body.project_id,
            location_id=body.location_id,
            source_prefix=body.source_prefix,
            source_prefixes=body.source_prefixes,
            created_by=getattr(request.state, "created_by", None),
            runtime=runtime,
        )

        logger.info(
            "TRJ ingest completed: files=%s rows=%s source_prefix=%s",
            result.get("trj_file_count"),
            result.get("trajectory_count"),
            result.get("source_prefix"),
        )

        return TrjIngestResponse(**result)

    except FileNotFoundError as exc:
        logger.warning("TRJ ingest failed, no files found: %s", exc)
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    except ValueError as exc:
        logger.warning("TRJ ingest validation failed: %s", exc)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    except Exception as exc:
        logger.exception("TRJ ingest failed")
        raise HTTPException(
            status_code=500,
            detail=f"TRJ ingest failed: {exc}",
        ) from exc


@router.post("/stream")
@limiter.limit(_RL_TRJ_INGEST)
async def ingest_trj_stream_endpoint(
    request: Request,
    body: TrjIngestRequest,
) -> StreamingResponse:
    """Stream TRJ ingest progress as NDJSON, then the final result."""
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")
    runtime = getattr(request.app.state, "ingestify_runtime", None)

    queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()
    disconnected = {"flag": False}

    def progress_callback(progress: dict[str, Any]) -> None:
        queue.put_nowait(("progress", progress))

    async def watch_disconnect() -> None:
        while not disconnected["flag"]:
            if await request.is_disconnected():
                disconnected["flag"] = True
                return
            await asyncio.sleep(0.5)

    async def run_ingest() -> None:
        try:
            result = await ingest_trj_files_async(
                project_id=body.project_id,
                location_id=body.location_id,
                source_prefix=body.source_prefix,
                source_prefixes=body.source_prefixes,
                created_by=getattr(request.state, "created_by", None),
                runtime=runtime,
                progress_callback=progress_callback,
                cancel_check=lambda: disconnected["flag"],
            )
            await queue.put(("result", result))
        except InterruptedError:
            await queue.put(("error", {"status": 499, "detail": "TRJ ingest canceled by user."}))
        except FileNotFoundError as exc:
            await queue.put(("error", {"status": 404, "detail": str(exc)}))
        except ValueError as exc:
            await queue.put(("error", {"status": 400, "detail": str(exc)}))
        except Exception as exc:
            logger.exception("TRJ stream ingest failed")
            await queue.put(("error", {"status": 500, "detail": f"TRJ ingest failed: {exc}"}))

    async def event_generator():
        disconnect_task = asyncio.create_task(watch_disconnect())
        ingest_task = asyncio.create_task(run_ingest())
        try:
            while True:
                if disconnected["flag"]:
                    ingest_task.cancel()
                    break
                try:
                    event_type, payload = await asyncio.wait_for(queue.get(), timeout=0.5)
                except asyncio.TimeoutError:
                    if ingest_task.done():
                        break
                    continue
                line = json.dumps({"event": event_type, "data": payload}, default=str)
                yield f"{line}\n"
                if event_type in {"result", "error"}:
                    break
        finally:
            disconnected["flag"] = True
            disconnect_task.cancel()
            if not ingest_task.done():
                ingest_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await disconnect_task
            with contextlib.suppress(asyncio.CancelledError):
                await ingest_task

    return StreamingResponse(
        event_generator(),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/detect", response_model=TrjDetectResponse)
@limiter.limit(_RL_TRJ_INGEST)
def detect_trj_files_endpoint(
    request: Request,
    project_id: str = Query(""),
    location_id: str = Query(""),
    source_prefix: str | None = None,
    source_prefixes: list[str] = Query(default_factory=list),
) -> TrjDetectResponse:
    settings = get_settings()
    project_id = str(project_id or "").strip()
    location_id = str(location_id or "").strip()
    source_prefix_values = [str(p or "").strip() for p in source_prefixes if str(p or "").strip()]
    source_prefix = str(source_prefix or "").strip() or None
    if source_prefix and not source_prefix_values:
        source_prefix_values = [source_prefix]
    if not source_prefix_values and (not project_id or not location_id):
        raise HTTPException(status_code=400, detail="Select a TRJ folder or enter Project ID and Location / Custom ID.")
    if not source_prefix_values:
        source_prefix_values = [
            build_trj_source_prefix(
                project_id=project_id,
                location_id=location_id,
            )
        ]
    final_source_prefix = source_prefix_values[0] if len(source_prefix_values) == 1 else ";".join(source_prefix_values)
    blobs_by_name: dict[str, Any] = {}
    for prefix in source_prefix_values:
        for blob in find_trj_blobs(source_prefix=prefix):
            blobs_by_name[str(blob.name)] = blob
    blobs = sorted(blobs_by_name.values(), key=lambda blob: str(blob.name))
    valid_blobs, invalid_files = _validate_trj_blobs_for_detection(blobs, decode_payloads=False)
    valid_count = len(valid_blobs)
    total_count = len(blobs)
    folder_counts = _trj_folder_counts(source_prefix=final_source_prefix, blobs=valid_blobs) if valid_count else []
    if total_count == 0:
        message = (
            no_trj_files_message(
                project_id=project_id,
                location_id=location_id,
                source_prefix=final_source_prefix,
            )
            if project_id and location_id
            else f"No existing TRJ files found in GCS under {final_source_prefix}."
        )
    elif invalid_files:
        message = (
            f"{valid_count} valid TRJ file{'s' if valid_count != 1 else ''} detected. "
            f"{_invalid_trj_message(invalid_files)}"
        )
    else:
        message = f"{valid_count} TRJ file{'s' if valid_count != 1 else ''} detected."

    return TrjDetectResponse(
        project_id=project_id,
        location_id=location_id,
        bucket=settings.gcs_bucket_name,
        source_prefix=final_source_prefix,
        trj_file_count=valid_count,
        total_detected_trj_file_count=total_count,
        folder_counts=folder_counts,
        invalid_trj_files=invalid_files,
        message=message,
    )


@router.post("/async", response_model=AsyncJobAcceptedResponse, status_code=202)
@limiter.limit(_RL_TRJ_INGEST)
def ingest_trj_endpoint_async(
    request: Request,
    body: TrjIngestRequest,
    db: Session = Depends(get_db),
) -> AsyncJobAcceptedResponse:
    source_prefixes = body.source_prefixes or ([body.source_prefix] if body.source_prefix else [])
    if not source_prefixes:
        source_prefixes = [
            build_trj_source_prefix(
                project_id=body.project_id,
                location_id=body.location_id,
            )
        ]
    source_prefixes = [str(p or "").strip() for p in source_prefixes if str(p or "").strip()]
    idempotency_payload = {
        "project_id": body.project_id,
        "location_id": body.location_id,
        "source_prefix": body.source_prefix,
        "source_prefixes": source_prefixes,
    }
    idempotency_key = build_idempotency_key(AsyncJobType.TRJ_INGEST, idempotency_payload)
    existing_job = find_async_job_by_idempotency_key(db, idempotency_key=idempotency_key)
    if existing_job is not None:
        try:
            existing_status = AsyncJobStatus(existing_job.status)
        except ValueError:
            existing_status = None
        active = existing_status not in {None, AsyncJobStatus.COMPLETED, AsyncJobStatus.FAILED, AsyncJobStatus.CANCELED}
        if active and body.force_new:
            # Explicit retry: stop the in-flight run (the worker treats FAILED like
            # a cancel and bails) so a fresh transaction is created below. This
            # covers the case where the client never learned the job id because the
            # original accept response was lost with the dropped connection.
            request_async_job_abandon_for_retry(
                db,
                job_id=str(existing_job.trans_id),
                reason="Abandoned by client retry so a fresh TRJ run can start.",
            )
            db.commit()
        elif active:
            return AsyncJobAcceptedResponse(
                job_id=str(existing_job.trans_id),
                status=existing_status,
                queue=settings.queue_db,
                request_id=getattr(request.state, "correlation_id", "unknown"),
            )
    # Cheap existence probe only — the worker does the one authoritative listing.
    # Avoids materializing every object under the folder on the request path.
    if not trj_blobs_exist(source_prefixes=source_prefixes):
        raise HTTPException(
            status_code=404,
            detail=no_trj_files_message(
                project_id=body.project_id,
                location_id=body.location_id,
                source_prefix=";".join(source_prefixes),
            ),
        )

    run = create_async_job(
        db,
        job_type=AsyncJobType.TRJ_INGEST,
        correlation_id=getattr(request.state, "correlation_id", "unknown"),
        idempotency_key=idempotency_key,
        payload={
            "project_id": body.project_id,
            "location_id": body.location_id,
            "source_prefix": body.source_prefix,
            "source_prefixes": source_prefixes,
        },
        project_ref=body.project_id,
        created_by=getattr(request.state, "created_by", None),
    )
    envelope = AsyncJobEnvelope(
        job_id=str(run.trans_id),
        job_type=AsyncJobType.TRJ_INGEST,
        correlation_id=getattr(request.state, "correlation_id", "unknown"),
        idempotency_key=idempotency_key,
    )
    try:
        # TRJ ingest is processed by the DB worker; publish straight to the DB
        # queue instead of routing through the transaction worker (which only
        # forwards TRJ jobs), removing one queue hop from the 0% startup window.
        set_async_job_status(db, job_id=str(run.trans_id), status=AsyncJobStatus.DB_QUEUED)
        db.commit()
        publish_message(settings.queue_db, envelope.model_dump(mode="json"))
    except Exception as exc:
        db.rollback()
        try:
            set_async_job_status(
                db,
                job_id=str(run.trans_id),
                status=AsyncJobStatus.FAILED,
                error=f"Queue unavailable for async processing: {exc}",
                error_stage="enqueue",
                error_code="QUEUE_CONNECTION_ERROR",
            )
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("TRJ async enqueue failure status update failed")
        logger.exception("TRJ async enqueue failed")
        raise HTTPException(status_code=503, detail=f"Queue unavailable for async processing: {exc}") from exc

    return AsyncJobAcceptedResponse(
        job_id=str(run.trans_id),
        status=AsyncJobStatus.DB_QUEUED,
        queue=settings.queue_db,
        request_id=getattr(request.state, "correlation_id", "unknown"),
    )


class TrjFileUploadResponse(BaseModel):
    accepted: int
    trans_id: str
    file_type: str = "trj"
    source_file: str
    written_job_rows: int
    message: str


@router.post("/upload/trj", response_model=TrjFileUploadResponse)
@limiter.limit(_RL_TRJ_INGEST)
async def upload_trj_file_endpoint(
    request: Request,
    file: UploadFile = File(...),
    created_by: str = Form(default="trj_api"),
    trans_id: str | None = Form(default=None),
    include_raw_segment_b64: bool = Form(default=False),
    project_id: str = Form(default=""),
    location_id: str = Form(default=""),
) -> TrjFileUploadResponse:
    """Single-file TRJ upload."""
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")

    filename = (file.filename or "").strip()
    if not filename.lower().endswith(".trj"):
        raise HTTPException(status_code=400, detail="Only .trj files are supported")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file")

    from app.trj.ingestify.runtime import build_trj_form_from_bytes_worker, get_ingestify_runtime
    from app.trj.ingestify.dimension_context import prepare_trj_dimension_context
    from app.trj.ingestify.trj_publish import publish_trj_upload_form
    from app.trj.ingestify.jobs import _create_trj_ingest_run, _finalize_trj_ingest_run

    runtime = getattr(request.app.state, "ingestify_runtime", None) or get_ingestify_runtime()
    loop = asyncio.get_running_loop()
    upload_form = await loop.run_in_executor(
        runtime.parse_pool,
        build_trj_form_from_bytes_worker,
        filename,
        file_bytes,
        created_by,
        include_raw_segment_b64,
    )
    if not upload_form.validation_status:
        raise HTTPException(status_code=400, detail="; ".join(upload_form.validation_errors))

    session = get_session_factory()()
    try:
        dim_context = prepare_trj_dimension_context(
            session,
            form=upload_form,
            created_by=created_by,
            project_id=project_id,
            location_id=location_id,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()

    resolved_trans_id = uuid.UUID(trans_id) if trans_id else uuid.uuid4()

    # Parent the file to a trj_ingest_run row so DB validation / export / analytics
    # (all keyed on parent_trans_id / trans_type='trj_ingest_run') can find it.
    # Only meaningful when a project + location were provided to resolve a run.
    parent_run_id = None
    if project_id.strip() and location_id.strip():
        parent_run_id = _create_trj_ingest_run(
            get_session_factory(),
            project_id=project_id.strip(),
            location_id=location_id.strip(),
            source_prefix=filename,
            total_files=1,
            created_by=created_by,
        )

    write_result = publish_trj_upload_form(
        form=upload_form,
        pubsub=runtime.pubsub,
        trans_id=resolved_trans_id,
        parent_trans_id=parent_run_id,
        created_by=created_by,
        wait_for_ack=True,
        loc_id=dim_context["loc_id"],
        proj_id=dim_context["proj_id"],
        project_code=dim_context["project_code"],
        vehicle_type_ids=dim_context["vehicle_type_ids"],
    )

    if parent_run_id is not None:
        _finalize_trj_ingest_run(
            get_session_factory(),
            run_id=parent_run_id,
            status="completed",
            trj_file_count=1,
            trajectory_count=int(write_result.get("job_rows") or 0),
            skipped_file_count=0,
        )

    return TrjFileUploadResponse(
        accepted=1,
        trans_id=str(resolved_trans_id),
        source_file=filename,
        written_job_rows=int(write_result.get("job_rows") or 0),
        message=f"Queued {write_result.get('job_rows', 0)} trajectory rows.",
    )
