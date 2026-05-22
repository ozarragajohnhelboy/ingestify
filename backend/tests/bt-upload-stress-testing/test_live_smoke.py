"""Optional live smoke (pytest -m stress). Default unit test run skips these."""

from __future__ import annotations

import os

import httpx
import pytest

pytestmark = pytest.mark.stress

BASE = os.environ.get("STRESS_BASE_URL", "http://127.0.0.1:8010").rstrip("/")
PREFIX = os.environ.get("STRESS_DESTINATION_PREFIX", "moved-from-storage/26-stress/001")


@pytest.fixture
def client() -> httpx.Client:
    return httpx.Client(base_url=BASE, timeout=30.0)


def test_live_health(client: httpx.Client) -> None:
    r = client.get("/health")
    assert r.status_code == 200


def test_live_upload_limits(client: httpx.Client) -> None:
    r = client.get("/api/upload/limits")
    assert r.status_code == 200
    data = r.json()
    assert "max_file_mb" in data
    assert "bucket" in data


def test_live_upload_diff(client: httpx.Client) -> None:
    r = client.post(
        "/api/upload/diff",
        json={
            "destination_prefix": PREFIX,
            "planned_paths": ["Manual-counts/Cars/a.csv", "Manual-counts/Bikes/b.csv"],
        },
    )
    assert r.status_code == 200
    data = r.json()
    assert "new_files" in data
    assert "prefix" in data
