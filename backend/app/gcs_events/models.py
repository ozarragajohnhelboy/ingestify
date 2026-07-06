"""Decode GCS object notifications from Google Cloud Pub/Sub messages."""
from __future__ import annotations

import base64
import json
from typing import Any

from pydantic import BaseModel, Field


class GcsObjectNotification(BaseModel):
    """Shape of a GCS OBJECT_FINALIZE notification body."""

    kind: str | None = None
    id: str | None = None
    name: str = Field(..., min_length=1)
    bucket: str = Field(..., min_length=1)
    content_type: str | None = Field(None, alias="contentType")
    size: str | int | None = None
    time_created: str | None = Field(None, alias="timeCreated")
    updated: str | None = None
    etag: str | None = None

    model_config = {"populate_by_name": True}


class GcsTrjIngestEvent(BaseModel):
    """Normalized event consumed by the Pub/Sub TRJ handler."""

    event_type: str = "gcs.object.finalize"
    bucket: str
    object_name: str
    gcs_uri: str
    project_id: str
    location_id: str
    etag: str | None = None
    size_bytes: int | None = None
    content_type: str | None = None


class IngestResult(BaseModel):
    object_name: str
    ingested: bool
    skipped: bool = False
    skipped_reason: str | None = None
    trans_id: str | None = None
    job_rows: int = 0
    object_rows: int = 0


def _coerce_size_bytes(value: str | int | None) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def decode_gcs_notification_bytes(data: bytes) -> GcsObjectNotification:
    """Parse raw Pub/Sub message.data (already base64-decoded by the client)."""
    try:
        payload = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("Pub/Sub message data is not valid JSON") from exc
    if not isinstance(payload, dict):
        raise ValueError("Pub/Sub message data must be a JSON object")
    return GcsObjectNotification.model_validate(payload)


def decode_pubsub_envelope(envelope: dict[str, Any]) -> GcsObjectNotification:
    """Parse a Pub/Sub push-style envelope (message.data is base64)."""
    message = envelope.get("message")
    if not isinstance(message, dict):
        raise ValueError("Pub/Sub envelope missing message object")
    raw = message.get("data")
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("Pub/Sub message missing base64 data")
    return decode_gcs_notification_bytes(base64.b64decode(raw))


def notification_to_trj_event(
    notification: GcsObjectNotification,
    *,
    project_id: str,
    location_id: str,
) -> GcsTrjIngestEvent:
    object_name = notification.name.replace("\\", "/").strip()
    bucket = notification.bucket.strip()
    return GcsTrjIngestEvent(
        bucket=bucket,
        object_name=object_name,
        gcs_uri=f"gs://{bucket}/{object_name}",
        project_id=project_id,
        location_id=location_id,
        etag=(notification.etag or None),
        size_bytes=_coerce_size_bytes(notification.size),
        content_type=notification.content_type,
    )
