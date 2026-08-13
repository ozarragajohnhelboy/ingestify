"""Tests for optional Pub/Sub push JWT verification."""
from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app.gcs_events import push_auth


def test_verify_pubsub_push_request_skips_when_disabled(monkeypatch) -> None:
    settings = MagicMock()
    settings.gcs_pubsub_verify_jwt = False
    monkeypatch.setattr(push_auth, "get_settings", lambda: settings)

    push_auth.verify_pubsub_push_request(MagicMock())


def test_verify_pubsub_push_request_requires_audience_when_enabled(monkeypatch) -> None:
    settings = MagicMock()
    settings.gcs_pubsub_verify_jwt = True
    settings.gcs_pubsub_push_audience = ""
    monkeypatch.setattr(push_auth, "get_settings", lambda: settings)

    with pytest.raises(HTTPException) as exc_info:
        push_auth.verify_pubsub_push_request(MagicMock())
    assert exc_info.value.status_code == 503


def test_verify_pubsub_push_request_requires_bearer_token(monkeypatch) -> None:
    settings = MagicMock()
    settings.gcs_pubsub_verify_jwt = True
    settings.gcs_pubsub_push_audience = "https://example.test/push"
    monkeypatch.setattr(push_auth, "get_settings", lambda: settings)

    request = MagicMock()
    request.headers.get.return_value = ""

    with pytest.raises(HTTPException) as exc_info:
        push_auth.verify_pubsub_push_request(request)
    assert exc_info.value.status_code == 401
    assert "Bearer" in str(exc_info.value.detail)
