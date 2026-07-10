"""REST API push endpoint for GCS Pub/Sub (OBJECT_FINALIZE)."""
from __future__ import annotations

import base64
import json
import logging
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.config import get_settings
from app.gcs_events.json_export.handler import JSON_EXPORT_CREATED_BY
from app.gcs_events.message_processor import process_gcs_notification_bytes
from app.gcs_events.push_auth import verify_pubsub_push_request

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/gcs-events", tags=["gcs-events"])


class PubSubPushMessage(BaseModel):
    data: str | None = None
    message_id: str | None = Field(None, alias="messageId")
    publish_time: str | None = Field(None, alias="publishTime")
    attributes: dict[str, str] | None = None

    model_config = {"populate_by_name": True}


class PubSubPushEnvelope(BaseModel):
    message: PubSubPushMessage
    subscription: str | None = None


class PubSubPushResponse(BaseModel):
    status: str
    detail: str


def decode_push_message_data(envelope: PubSubPushEnvelope) -> bytes:
    raw = envelope.message.data
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("Pub/Sub push message missing base64 data")
    return base64.b64decode(raw)


@router.get("/health")
async def gcs_events_health(request: Request) -> dict[str, str]:
    runtime = getattr(request.app.state, "ingestify_runtime", None)
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        return {"status": "degraded", "detail": startup_error}
    if runtime is None:
        return {"status": "degraded", "detail": "ingestify runtime not started"}
    return {"status": "ok"}


@router.post("/pubsub/push", response_model=PubSubPushResponse)
async def pubsub_push_endpoint(request: Request, envelope: PubSubPushEnvelope) -> PubSubPushResponse:
    """
    Google Pub/Sub push subscription target.

    Flow: Pub/Sub POST → decode message.data →
    (A) inline JSON export ingest, or (B) GCS notification → download JSON/TRJ → DB.
    Return 200 to ack; 5xx triggers Pub/Sub retry.
    """
    verify_pubsub_push_request(request)

    data_len = len((envelope.message.data or "").strip())
    logger.info(
        "Pub/Sub push received message_id=%s subscription=%s data_b64_len=%s",
        envelope.message.message_id or "",
        envelope.subscription or "",
        data_len,
    )

    runtime = getattr(request.app.state, "ingestify_runtime", None)
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"Ingest unavailable: {startup_error}")
    if runtime is None:
        raise HTTPException(status_code=503, detail="Ingestify runtime not started")

    try:
        payload = decode_push_message_data(envelope)
    except Exception as exc:
        logger.warning("Invalid Pub/Sub push envelope: %s", exc)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    from app.gcs_events.models import payload_summary

    try:
        decoded_preview = json.loads(payload.decode("utf-8"))
        if isinstance(decoded_preview, dict):
            logger.info("Pub/Sub message.data decoded: %s", payload_summary(decoded_preview))
        else:
            logger.info("Pub/Sub message.data decoded non-object type=%s", type(decoded_preview).__name__)
    except Exception as exc:
        logger.warning("Pub/Sub message.data not JSON after base64 decode (%s); len=%s", exc, len(payload))

    settings = get_settings()
    trj_created_by = (settings.gcs_pubsub_created_by or "gcs_pubsub_ingest").strip()
    ok, detail = await process_gcs_notification_bytes(
        payload,
        runtime=runtime,
        trj_created_by=trj_created_by,
        json_created_by=JSON_EXPORT_CREATED_BY,
    )
    message_id = envelope.message.message_id or ""
    if ok:
        logger.info("Pub/Sub push ack message_id=%s detail=%s", message_id, detail)
        return PubSubPushResponse(status="ok", detail=detail)

    logger.error("Pub/Sub push failed message_id=%s detail=%s", message_id, detail)
    raise HTTPException(status_code=500, detail=detail)


def envelope_from_message_data_dict(payload: dict[str, Any]) -> PubSubPushEnvelope:
    """Build a push envelope from decoded message.data (GCS notification or inline export)."""
    encoded = base64.b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
    return PubSubPushEnvelope(
        message=PubSubPushMessage(data=encoded, messageId="local-replay"),
        subscription="local-replay",
    )


def envelope_from_gcs_notification_dict(payload: dict[str, Any]) -> PubSubPushEnvelope:
    """Build a push envelope from a raw GCS notification object (for local replay)."""
    return envelope_from_message_data_dict(payload)
