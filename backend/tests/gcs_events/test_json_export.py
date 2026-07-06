"""Tests for external JSON export ingest."""
from __future__ import annotations

import json
import uuid
from pathlib import Path

import pytest

from app.gcs_events.json_export.mapper import build_header_copy, build_job_and_object_copies
from app.gcs_events.json_export.models import parse_export_document_bytes, primary_location_id

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SAMPLE_JSON = FIXTURES / "sample_external_export.json"


def test_parse_sample_external_export_fixture() -> None:
    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    assert document.transaction.transaction_id
    assert len(document.trajectories) == 139


def test_primary_location_id_splits_commas() -> None:
    assert primary_location_id("077,078,079") == "077"


def test_mapper_builds_job_and_object_rows() -> None:
    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    trans_id = uuid.UUID(document.transaction.transaction_id)
    parents, children = build_job_and_object_copies(
        document,
        trans_id=trans_id,
        loc_id=None,
        created_by="test",
    )
    assert len(parents) == len(document.trajectories)
    assert len(children) == len(document.trajectories)
    assert children[0].entry_name == "W"
    assert children[0].exit_name == "E"
    assert children[0].movement == "ET"
    assert children[0].types == "FHWA3"
    assert parents[0].interval_start is not None


def test_header_copy_uses_external_source() -> None:
    document = parse_export_document_bytes(SAMPLE_JSON.read_bytes())
    header = build_header_copy(
        document,
        trans_id=uuid.UUID(document.transaction.transaction_id),
        proj_id=None,
        object_name="moved-from-storage/test/test/exports/sample.json",
        created_by="test",
        content_sha256="abc",
    )
    assert header.source == "external_json_export"
    assert header.payload is not None
    assert header.payload["trajectory_count"] == 139


def test_try_build_json_event_from_notification() -> None:
    from app.gcs_events.json_export.handler import try_build_json_event_from_notification_bytes

    body = json.dumps(
        {
            "name": "moved-from-storage/26-040010/001/exports/export.json",
            "bucket": "ndsdata-video-auto-processing",
        }
    ).encode("utf-8")
    event = try_build_json_event_from_notification_bytes(body)
    assert event is not None
    assert event.object_name.endswith(".json")


def test_try_build_json_event_ignores_trj() -> None:
    from app.gcs_events.json_export.handler import try_build_json_event_from_notification_bytes

    body = json.dumps(
        {
            "name": "moved-from-storage/26-040010/001/trajectories/foo.trj",
            "bucket": "bkt",
        }
    ).encode("utf-8")
    assert try_build_json_event_from_notification_bytes(body) is None
