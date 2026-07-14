"""Decode GCS object notifications from Google Cloud Pub/Sub messages."""
from __future__ import annotations

import base64
import json
import logging
from typing import Any

from pydantic import BaseModel, Field, ValidationError

logger = logging.getLogger(__name__)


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


def payload_summary(payload: dict[str, Any], *, preview_limit: int = 400) -> str:
    """Short log-safe description of a decoded JSON object."""
    keys = sorted(str(key) for key in payload.keys())
    try:
        text = json.dumps(payload, default=str)
    except TypeError:
        text = str(payload)
    if len(text) > preview_limit:
        text = f"{text[:preview_limit]}..."
    return f"keys={keys} body={text}"


def decode_gcs_notification_bytes(data: bytes) -> GcsObjectNotification:
    """Parse raw Pub/Sub message.data (already base64-decoded by the client)."""
    try:
        payload = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("Pub/Sub message data is not valid JSON") from exc
    if not isinstance(payload, dict):
        raise ValueError("Pub/Sub message data must be a JSON object")

    # Some senders base64-encode the full push envelope instead of the GCS object JSON.
    if "message" in payload and "name" not in payload and "bucket" not in payload:
        logger.warning(
            "message.data looks like a Pub/Sub push envelope (not a GCS object); unwrapping: %s",
            payload_summary(payload),
        )
        return decode_pubsub_envelope(payload)

    logger.info("Decoded GCS notification payload: %s", payload_summary(payload))
    try:
        return GcsObjectNotification.model_validate(payload)
    except ValidationError as exc:
        logger.warning(
            "GCS notification validation failed: %s payload=%s",
            exc,
            payload_summary(payload),
        )
        raise ValueError(f"Invalid GCS notification: {exc}") from exc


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
