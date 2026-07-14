"""Tests for GCS Pub/Sub TRJ ingest (isolated module)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.gcs_events.models import (
    GcsObjectNotification,
    decode_gcs_notification_bytes,
    decode_pubsub_envelope,
    notification_to_trj_event,
)
from app.gcs_events.path_parser import parse_trj_path

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def test_decode_gcs_notification_from_fixture() -> None:
    raw = (FIXTURES / "sample_gcs_notification.json").read_bytes()
    notification = decode_gcs_notification_bytes(raw)
    assert notification.name.endswith(".trj")
    assert notification.bucket == "example-bucket"


def test_decode_pubsub_push_envelope() -> None:
    notification_body = {
        "kind": "storage#object",
        "name": "moved-from-storage/26-040010/001/trajectories/a.trj",
        "bucket": "example-bucket",
    }
    import base64

    envelope = {
        "message": {
            "data": base64.b64encode(json.dumps(notification_body).encode("utf-8")).decode("ascii"),
            "messageId": "1",
        }
    }
    notification = decode_pubsub_envelope(envelope)
    assert notification.name.endswith("a.trj")


def test_decode_gcs_notification_unwraps_nested_push_envelope() -> None:
    import base64

    notification_body = {
        "kind": "storage#object",
        "name": "moved-from-storage/test/exports/sample.json",
        "bucket": "example-bucket",
    }
    nested = {
        "message": {
            "data": base64.b64encode(json.dumps(notification_body).encode("utf-8")).decode("ascii"),
            "messageId": "nested-1",
        },
        "subscription": "projects/test/subscriptions/test-sub",
    }
    notification = decode_gcs_notification_bytes(json.dumps(nested).encode("utf-8"))
    assert notification.bucket == "example-bucket"
    assert notification.name.endswith("sample.json")


@pytest.mark.parametrize(
    ("object_name", "expected_project", "expected_location"),
    [
        (
            "moved-from-storage/26-040010/001/trajectories/foo.trj",
            "26-040010",
            "001",
        ),
        (
            "moved-from-storage/26-360050/test/trajectories/sub/file.trj",
            "26-360050",
            "test",
        ),
    ],
)
def test_parse_trj_path(object_name: str, expected_project: str, expected_location: str) -> None:
    parsed = parse_trj_path(object_name, moved_from_prefix="moved-from-storage/")
    assert parsed is not None
    assert parsed.project_id == expected_project
    assert parsed.location_id == expected_location


@pytest.mark.parametrize(
    "object_name",
    [
        "moved-from-storage/26-040010/001/manual-counts/file.csv",
        "other-prefix/26-040010/001/trajectories/file.trj",
        "moved-from-storage/26-040010/file.trj",
    ],
)
def test_parse_trj_path_rejects_non_trj_or_short_paths(object_name: str) -> None:
    assert parse_trj_path(object_name, moved_from_prefix="moved-from-storage/") is None


def test_notification_to_trj_event() -> None:
    notification = GcsObjectNotification.model_validate(
        {
            "name": "moved-from-storage/26-040010/001/trajectories/a.trj",
            "bucket": "bkt",
            "contentType": "application/octet-stream",
            "size": "99",
            "etag": "e1",
        }
    )
    event = notification_to_trj_event(notification, project_id="26-040010", location_id="001")
    assert event.gcs_uri == "gs://bkt/moved-from-storage/26-040010/001/trajectories/a.trj"
    assert event.size_bytes == 99
    assert event.etag == "e1"


def test_try_build_event_ignores_csv() -> None:
    from app.gcs_events.trj_handler import try_build_trj_event_from_notification_bytes

    body = json.dumps(
        {
            "name": "moved-from-storage/26-040010/001/manual-counts/Cars/file.csv",
            "bucket": "bkt",
        }
    ).encode("utf-8")
    assert try_build_trj_event_from_notification_bytes(body, moved_from_prefix="moved-from-storage/") is None
