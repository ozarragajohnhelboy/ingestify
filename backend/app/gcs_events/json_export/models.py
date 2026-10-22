"""Pydantic models for other-team JSON export documents."""
from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator

# Google Pub/Sub maximum message size (hard platform limit).
PUBSUB_MAX_MESSAGE_BYTES = 10 * 1024 * 1024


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
    chunk_index: int | None = None
    total_chunks: int | None = None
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
    # Optional: BRD indexes the message on transaction.chunk_index. When omitted,
    # ingest uses the transaction header instead of defaulting to 0.
    chunk_index: int | None = None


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


def looks_like_inline_json_export_payload(payload: dict[str, Any]) -> bool:
    """True when payload shape matches an external JSON export (Concept B)."""
    transaction = payload.get("transaction")
    trajectories = payload.get("trajectories")
    return (
        isinstance(transaction, dict)
        and isinstance(trajectories, list)
        and len(trajectories) > 0
    )


def try_parse_inline_json_export_payload(data: bytes) -> dict[str, Any] | None:
    """Return the export dict when data is inline JSON export; otherwise None."""
    try:
        payload = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    if not looks_like_inline_json_export_payload(payload):
        return None
    return payload


def inline_json_export_object_name(document: ExternalExportDocument) -> str:
    """Logical object name for DB provenance when export arrived via Pub/Sub only."""
    path = (document.transaction.storage_path or "").strip()
    if path:
        normalized = path.replace("\\", "/").strip("/")
        if normalized.lower().endswith(".json"):
            return normalized
        return f"{normalized}/inline-export.json"
    return f"pubsub/inline/{document.transaction.transaction_id}.json"


def inline_json_export_object_name_from_payload(payload: dict[str, Any]) -> str:
    transaction = payload.get("transaction")
    if isinstance(transaction, dict):
        transaction_id = str(transaction.get("transaction_id") or "").strip()
        storage_path = str(transaction.get("storage_path") or "").strip()
        if storage_path:
            normalized = storage_path.replace("\\", "/").strip("/")
            if normalized.lower().endswith(".json"):
                return normalized
            return f"{normalized}/inline-export.json"
        if transaction_id:
            return f"pubsub/inline/{transaction_id}.json"
    return "pubsub/inline/unknown.json"


def parse_export_document_bytes(data: bytes) -> ExternalExportDocument:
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


def resolve_total_chunks(document: ExternalExportDocument) -> int | None:
    tx = document.transaction
    if tx.total_chunks is not None:
        return int(tx.total_chunks)
    if tx.chunk_count is not None:
        try:
            return int(tx.chunk_count)
        except (TypeError, ValueError):
            return None
    return None


def resolve_message_chunk_index(document: ExternalExportDocument) -> int:
    tx = document.transaction
    if tx.chunk_index is not None:
        return int(tx.chunk_index)
    if document.chunks:
        return int(document.chunks[0].chunk_index)
    if document.trajectories and document.trajectories[0].chunk_index is not None:
        return int(document.trajectories[0].chunk_index)
    return 0


def is_multi_chunk_export(document: ExternalExportDocument) -> bool:
    total = resolve_total_chunks(document)
    return total is not None and total > 1
