"""Verify Google Pub/Sub push JWT (optional — disable for local replay)."""
from __future__ import annotations

import logging

from fastapi import HTTPException, Request

from app.config import get_settings

logger = logging.getLogger(__name__)


def verify_pubsub_push_request(request: Request) -> None:
    settings = get_settings()
    if not settings.gcs_pubsub_verify_jwt:
        return

    audience = (settings.gcs_pubsub_push_audience or "").strip()
    if not audience:
        raise HTTPException(
            status_code=503,
            detail="GCS_PUBSUB_PUSH_AUDIENCE is required when GCS_PUBSUB_VERIFY_JWT=true",
        )

    auth_header = (request.headers.get("authorization") or "").strip()
    if not auth_header.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing Pub/Sub push Bearer token")

    token = auth_header.split(" ", 1)[1].strip()
    try:
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token

        id_token.verify_oauth2_token(token, google_requests.Request(), audience=audience)
    except Exception as exc:
        logger.warning("Pub/Sub push JWT verification failed: %s", exc)
        raise HTTPException(status_code=401, detail="Invalid Pub/Sub push token") from exc
