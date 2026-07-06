"""Pydantic models for other-team JSON export documents."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator


class ExternalTransaction(BaseModel):
    transaction_id: str
    instance_id: str | None = None
    location_id: str
    project_id: str
    storage_path: str | None = None
    export_type: str | None = None
    export_version: str | None = None
    created_at: str | None = None
    survey_start: str | None = None
    survey_end: str | None = None
    duration_hours: str | float | None = None
    received_at: str | None = None
    source_service_account_email: str | None = None
    chunk_count: str | int | None = None
    status: str | None = None

    @field_validator("transaction_id")
    @classmethod
    def _strip_transaction_id(cls, value: str) -> str:
        text = str(value or "").strip()
        if not text:
            raise ValueError("transaction_id is required")
        return text


class ExternalChunk(BaseModel):
    transaction_id: str
    chunk_index: int = 0
    object_count: int | None = None
    payload_sha256: str | None = None
    received_at: str | None = None


class ExternalTrajectory(BaseModel):
    transaction_id: str
    trajectory_id: str
    class_code: str | None = None
    entry_time: str | None = None
    exit_time: str | None = None
    speed: float | None = None
    entry_code: str | None = None
    exit_code: str | None = None
    chunk_index: int = 0


class ExternalExportDocument(BaseModel):
    transaction: ExternalTransaction
    chunks: list[ExternalChunk] = Field(default_factory=list)
    trajectories: list[ExternalTrajectory] = Field(min_length=1)


class GcsJsonIngestEvent(BaseModel):
    bucket: str
    object_name: str
    gcs_uri: str


class JsonIngestResult(BaseModel):
    object_name: str
    transaction_id: str
    ingested: bool
    skipped: bool = False
    skipped_reason: str | None = None
    trans_id: str | None = None
    job_rows: int = 0
    object_rows: int = 0


def parse_export_document_bytes(data: bytes) -> ExternalExportDocument:
    import json

    payload = json.loads(data.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("JSON export must be an object")
    return ExternalExportDocument.model_validate(payload)


def parse_export_document_dict(payload: dict[str, Any]) -> ExternalExportDocument:
    return ExternalExportDocument.model_validate(payload)


def parse_datetime(value: str | None) -> datetime | None:
    text = (value or "").strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def primary_location_id(location_id: str) -> str:
    """Use first token when location_id is a comma-separated list."""
    text = str(location_id or "").strip()
    if not text:
        return text
    return text.split(",")[0].strip()
