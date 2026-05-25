from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.rate_limit import limiter
from app.config import get_settings
from app.services.async_contracts import AsyncJobAcceptedResponse, AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.async_jobs import build_idempotency_key, create_async_job, set_async_job_status
from app.services.rabbitmq_client import publish_message
from app.services.trj_ingest import (
    build_trj_source_prefix,
    find_trj_blobs,
    ingest_trj_files_to_database,
    no_trj_files_message,
)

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
    message: str


class TrjDetectResponse(BaseModel):
    project_id: str
    location_id: str
    bucket: str
    source_prefix: str
    trj_file_count: int
    message: str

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
def ingest_trj_endpoint(
    request: Request,
    body: TrjIngestRequest,
    db: Session = Depends(get_db),
) -> TrjIngestResponse:
    logger.info(
        "TRJ ingest requested: project_id=%s location_id=%s source_prefix=%s",
        body.project_id,
        body.location_id,
        body.source_prefix,
    )

    try:
        result = ingest_trj_files_to_database(
            db,
            project_id=body.project_id,
            location_id=body.location_id,
            source_prefix=body.source_prefix,
        )

        db.commit()

        logger.info(
            "TRJ ingest completed: files=%s rows=%s source_prefix=%s",
            result.get("trj_file_count"),
            result.get("trajectory_count"),
            result.get("source_prefix"),
        )

        return TrjIngestResponse(**result)

    except FileNotFoundError as exc:
        db.rollback()
        logger.warning("TRJ ingest failed, no files found: %s", exc)
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    except ValueError as exc:
        db.rollback()
        logger.warning("TRJ ingest validation failed: %s", exc)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    except Exception as exc:
        db.rollback()
        logger.exception("TRJ ingest failed")
        raise HTTPException(
            status_code=500,
            detail=f"TRJ ingest failed: {exc}",
        ) from exc


@router.get("/detect", response_model=TrjDetectResponse)
@limiter.limit(_RL_TRJ_INGEST)
def detect_trj_files_endpoint(
    request: Request,
    project_id: str = Query(..., min_length=1),
    location_id: str = Query(..., min_length=1),
    source_prefix: str | None = None,
) -> TrjDetectResponse:
    settings = get_settings()
    final_source_prefix = (
        source_prefix
        or build_trj_source_prefix(
            project_id=project_id,
            location_id=location_id,
        )
    )
    blobs = find_trj_blobs(source_prefix=final_source_prefix)
    count = len(blobs)
    if count == 0:
        message = no_trj_files_message(
            project_id=project_id,
            location_id=location_id,
            source_prefix=final_source_prefix,
        )
    else:
        message = f"{count} TRJ file{'s' if count != 1 else ''} detected."

    return TrjDetectResponse(
        project_id=project_id,
        location_id=location_id,
        bucket=settings.gcs_bucket_name,
        source_prefix=final_source_prefix,
        trj_file_count=count,
        message=message,
    )


@router.post("/async", response_model=AsyncJobAcceptedResponse, status_code=202)
@limiter.limit(_RL_TRJ_INGEST)
def ingest_trj_endpoint_async(
    request: Request,
    body: TrjIngestRequest,
    db: Session = Depends(get_db),
) -> AsyncJobAcceptedResponse:
    source_prefix = (
        body.source_prefix
        or build_trj_source_prefix(
            project_id=body.project_id,
            location_id=body.location_id,
        )
    )
    if not find_trj_blobs(source_prefix=source_prefix):
        raise HTTPException(
            status_code=404,
            detail=no_trj_files_message(
                project_id=body.project_id,
                location_id=body.location_id,
                source_prefix=source_prefix,
            ),
        )

    run = create_async_job(
        db,
        job_type=AsyncJobType.TRJ_INGEST,
        correlation_id=getattr(request.state, "correlation_id", "unknown"),
        idempotency_key=build_idempotency_key(
            AsyncJobType.TRJ_INGEST,
            {
                "project_id": body.project_id,
                "location_id": body.location_id,
                "source_prefix": body.source_prefix,
            },
        ),
        payload={
            "project_id": body.project_id,
            "location_id": body.location_id,
            "source_prefix": body.source_prefix,
        },
        project_ref=body.project_id,
        created_by=getattr(request.state, "created_by", None),
    )
    envelope = AsyncJobEnvelope(
        job_id=str(run.trans_id),
        job_type=AsyncJobType.TRJ_INGEST,
        correlation_id=getattr(request.state, "correlation_id", "unknown"),
        idempotency_key=build_idempotency_key(
            AsyncJobType.TRJ_INGEST,
            {
                "project_id": body.project_id,
                "location_id": body.location_id,
                "source_prefix": body.source_prefix,
            },
        ),
    )
    try:
        db.commit()
        publish_message(settings.queue_transaction, envelope.model_dump(mode="json"))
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
        status=AsyncJobStatus.QUEUED,
        queue=settings.queue_transaction,
        request_id=getattr(request.state, "correlation_id", "unknown"),
    )
