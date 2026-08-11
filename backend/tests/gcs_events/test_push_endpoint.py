"""Tests for Pub/Sub push REST endpoint."""
from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from app.gcs_events.push_app import app
from app.gcs_events.router import envelope_from_gcs_notification_dict, envelope_from_message_data_dict

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SAMPLE_GCS = FIXTURES / "sample_gcs_notification.json"


class _FakeRuntime:
    pubsub = object()


@pytest.fixture
def push_client(monkeypatch) -> TestClient:
    # Tests replay push envelopes locally; JWT verification is opt-in via env.
    monkeypatch.setattr("app.gcs_events.router.verify_pubsub_push_request", lambda _request: None)
    app.state.ingestify_runtime = _FakeRuntime()
    app.state.ingestify_startup_error = None
    return TestClient(app)


def test_health_ok(push_client: TestClient) -> None:
    response = push_client.get("/api/gcs-events/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_pubsub_push_json_route(push_client: TestClient) -> None:
    notification = json.loads(SAMPLE_GCS.read_text(encoding="utf-8"))
    notification["name"] = "moved-from-storage/test/test/exports/sample.json"
    envelope = envelope_from_gcs_notification_dict(notification).model_dump(by_alias=True)

    with patch(
        "app.gcs_events.router.process_gcs_notification_bytes",
        new=AsyncMock(return_value=(True, "json_ingested:test-id")),
    ):
        response = push_client.post("/api/gcs-events/pubsub/push", json=envelope)

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert "json_ingested" in response.json()["detail"]


def test_pubsub_push_inline_json_route(push_client: TestClient) -> None:
    export = json.loads((FIXTURES / "sample_external_export.json").read_text(encoding="utf-8"))
    export["trajectories"] = export["trajectories"][:1]
    envelope = envelope_from_message_data_dict(export).model_dump(by_alias=True)

    with patch(
        "app.gcs_events.router.process_gcs_notification_bytes",
        new=AsyncMock(return_value=(True, "json_inline_ingested:test-id")),
    ):
        response = push_client.post("/api/gcs-events/pubsub/push", json=envelope)

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert "json_inline_ingested" in response.json()["detail"]


def test_pubsub_push_returns_500_on_ingest_failure(push_client: TestClient) -> None:
    notification = json.loads(SAMPLE_GCS.read_text(encoding="utf-8"))
    notification["name"] = "moved-from-storage/test/test/exports/sample.json"
    envelope = envelope_from_gcs_notification_dict(notification).model_dump(by_alias=True)

    with patch(
        "app.gcs_events.router.process_gcs_notification_bytes",
        new=AsyncMock(return_value=(False, "GCS download failed")),
    ):
        response = push_client.post("/api/gcs-events/pubsub/push", json=envelope)

    assert response.status_code == 500


def test_pubsub_push_rejects_missing_data(push_client: TestClient) -> None:
    response = push_client.post(
        "/api/gcs-events/pubsub/push",
        json={"message": {"messageId": "1"}, "subscription": "local"},
    )
    assert response.status_code == 400
