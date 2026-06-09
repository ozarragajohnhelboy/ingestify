from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class AsyncJobType(str, Enum):
    METROCOUNT_PROCESS = "metrocount_process"
    TRJ_INGEST = "trj_ingest"
    UPLOAD_PLOT = "upload_plot"
    UPLOAD_PLOT_BULK = "upload_plot_bulk"


class AsyncJobStatus(str, Enum):
    QUEUED = "queued"
    RETRYING = "retrying"
    VALIDATING = "validating"
    DB_QUEUED = "db_queued"
    DB_PROCESSING = "db_processing"
    CANCELING = "canceling"
    CANCELED = "canceled"
    STATUS_QUEUED = "status_queued"
    COMPLETED = "completed"
    FAILED = "failed"


class AsyncJobEnvelope(BaseModel):
    job_id: str
    job_type: AsyncJobType
    correlation_id: str
    idempotency_key: str
    requested_at: datetime = Field(default_factory=datetime.utcnow)
    retry_count: int = 0
    retry_reason: str | None = None
    error_code: str | None = None
    error_stage: str | None = None
    payload: dict[str, Any] = Field(default_factory=dict)


class AsyncJobAcceptedResponse(BaseModel):
    job_id: str
    status: AsyncJobStatus
    queue: str
    request_id: str


class AsyncJobStatusResponse(BaseModel):
    job_id: str
    job_type: AsyncJobType
    status: AsyncJobStatus
    idempotency_key: str | None = None
    retry_count: int = 0
    retry_reason: str | None = None
    error_code: str | None = None
    error_stage: str | None = None
    requested_at: datetime | None = None
    updated_at: datetime | None = None
    result: dict[str, Any] | None = None
    progress: dict[str, Any] | None = None
    error: str | None = None
