from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.rate_limit import limiter
from app.config import get_settings
from app.services.trj_ingest import ingest_trj_files_to_database

router = APIRouter(prefix="/api/trj-ingest", tags=["trj-ingest"])
logger = logging.getLogger(__name__)

settings = get_settings()
_RL_TRJ_INGEST = f"{settings.rate_limit_multipart_per_min}/minute"


class TrjIngestRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    source_prefix: str | None = None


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