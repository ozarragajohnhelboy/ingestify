"""BT Upload API stress scenarios (httpx, no pytest required)."""

from __future__ import annotations

import os
import time
import uuid
from dataclasses import dataclass
from typing import Callable

import httpx

from real_fixtures import RealUploadFile, get_real_upload_files, real_data_summary

# Same project for all requests; location/custom id rotates (see destination_prefix()).
ROOT_PREFIX = os.environ.get("STRESS_ROOT_PREFIX", "moved-from-storage").strip().strip("/")
PROJECT_ID = os.environ.get("STRESS_PROJECT_ID", "26-stress").strip().strip("/")
LOCATION_COUNT = max(1, int(os.environ.get("STRESS_LOCATION_COUNT", "100")))
# If > 0: one location per "user" for N uploads (e.g. 100 users × 100 uploads → set to 100).
UPLOADS_PER_USER = max(0, int(os.environ.get("STRESS_UPLOADS_PER_USER", "0")))


@dataclass
class StressResult:
    name: str
    ok: bool
    status_code: int | None
    latency_ms: float
    error: str | None = None


def _headers() -> dict[str, str]:
    return {"X-Request-ID": f"stress-{uuid.uuid4().hex[:12]}"}


def _location_id(iteration: int) -> str:
    if UPLOADS_PER_USER > 0:
        slot = (iteration // UPLOADS_PER_USER) % LOCATION_COUNT
    else:
        slot = iteration % LOCATION_COUNT
    return str(slot + 1).zfill(3)


def destination_prefix(iteration: int) -> str:
    """
    GCS path like the BT Upload UI: {root}/{project_id}/{location_id}.

    Override entirely with STRESS_DESTINATION_PREFIX if set (legacy single-prefix mode).
    """
    override = os.environ.get("STRESS_DESTINATION_PREFIX", "").strip().strip("/")
    if override:
        return override
    location = _location_id(iteration)
    return f"{ROOT_PREFIX}/{PROJECT_ID}/{location}"


def stress_path_summary() -> str:
    real_summary = real_data_summary()
    if real_summary:
        return real_summary
    override = os.environ.get("STRESS_DESTINATION_PREFIX", "").strip()
    if override:
        return f"prefix={override} (fixed override)"
    per_user = f", {UPLOADS_PER_USER} uploads/location" if UPLOADS_PER_USER > 0 else ", 1 location/request"
    return (
        f"project={PROJECT_ID}  locations=001..{str(LOCATION_COUNT).zfill(3)}"
        f"  ({LOCATION_COUNT} slots{per_user})  (synthetic)"
    )


def _manual_count_path(index: int) -> str:
    return f"Manual-counts/Cars/stress_file_{index:04d}.csv"


def _pick_upload_target(iteration: int) -> tuple[str, str, bytes, str]:
    """(destination_prefix, object_name, file_bytes, content_type)."""
    fixtures = get_real_upload_files()
    if fixtures:
        item: RealUploadFile = fixtures[iteration % len(fixtures)]
        return (
            item.destination_prefix,
            item.object_name,
            item.read_bytes(),
            item.content_type,
        )
    prefix = destination_prefix(iteration)
    object_name = _manual_count_path(iteration % 1000)
    return prefix, object_name, _stress_file_bytes(), "text/csv"


def _planned_paths_for_diff(iteration: int, batch_size: int = 25) -> list[str]:
    fixtures = get_real_upload_files()
    if fixtures:
        start = iteration * batch_size
        return [fixtures[(start + i) % len(fixtures)].object_name for i in range(min(batch_size, len(fixtures)))]
    start = (iteration * batch_size) % 500
    return [_manual_count_path(start + i) for i in range(batch_size)]


def _stress_file_bytes() -> bytes:
    """Small CSV payload uploaded to GCS (plot may succeed or fail in workers)."""
    return (
        b"movement,entry_name,exit_name,count\n"
        b"NT,N,T,1\n"
    )


def _upload_bytes_to_gcs(upload_url: str, payload: bytes) -> None:
    total = len(payload)
    headers = {
        "Content-Length": str(total),
        "Content-Range": f"bytes 0-{total - 1}/{total}",
        "Content-Type": "text/csv",
    }
    with httpx.Client(timeout=120.0, follow_redirects=True) as gcs_client:
        put = gcs_client.put(upload_url, content=payload, headers=headers)
        if put.status_code not in (200, 201):
            raise RuntimeError(f"GCS PUT {put.status_code}: {put.text[:240]}")


def scenario_limits(client: httpx.Client, _iteration: int) -> StressResult:
    t0 = time.perf_counter()
    try:
        r = client.get("/api/upload/limits", headers=_headers())
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("limits", r.is_success, r.status_code, ms, None if r.is_success else r.text[:200])
    except Exception as exc:
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("limits", False, None, ms, str(exc))


def scenario_diff(client: httpx.Client, iteration: int) -> StressResult:
    fixtures = get_real_upload_files()
    if fixtures:
        item = fixtures[iteration % len(fixtures)]
        prefix = item.destination_prefix
    else:
        prefix = destination_prefix(iteration)
    planned = _planned_paths_for_diff(iteration)
    body = {"destination_prefix": prefix, "planned_paths": planned}
    t0 = time.perf_counter()
    try:
        r = client.post("/api/upload/diff", json=body, headers=_headers(), timeout=120.0)
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("diff", r.is_success, r.status_code, ms, None if r.is_success else r.text[:200])
    except Exception as exc:
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("diff", False, None, ms, str(exc))


def _plot_bulk_body(prefix: str, object_name: str, gcs_uri: str) -> dict:
    return {
        "destination_prefix": prefix,
        "plot_project_code": os.environ.get("STRESS_PLOT_PROJECT_CODE") or None,
        "items": [{"gcs_uri": gcs_uri, "object_name": object_name}],
    }


def scenario_resumable_init(client: httpx.Client, iteration: int) -> StressResult:
    prefix, object_name, payload, content_type = _pick_upload_target(iteration)
    body = {
        "destination_prefix": prefix,
        "object_name": object_name,
        "content_type": content_type,
        "size_bytes": len(payload),
        "upload_origin": os.environ.get("STRESS_UPLOAD_ORIGIN", "http://localhost:8080"),
    }
    t0 = time.perf_counter()
    try:
        r = client.post("/api/upload/resumable/init", json=body, headers=_headers(), timeout=60.0)
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("resumable_init", r.is_success, r.status_code, ms, None if r.is_success else r.text[:200])
    except Exception as exc:
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("resumable_init", False, None, ms, str(exc))


def scenario_bt_upload(client: httpx.Client, iteration: int) -> StressResult:
    """
    Full BT upload: resumable init → PUT bytes → plot/bulk (sync ingestify).

    With STRESS_USE_REAL_DATA=1, uploads CSVs from repo manual-counts/ (real Microtally files).
    """
    prefix, object_name, payload, content_type = _pick_upload_target(iteration)
    t0 = time.perf_counter()
    try:
        init_body = {
            "destination_prefix": prefix,
            "object_name": object_name,
            "content_type": content_type,
            "size_bytes": len(payload),
            "upload_origin": os.environ.get("STRESS_UPLOAD_ORIGIN", "http://localhost:8080"),
        }
        init_resp = client.post(
            "/api/upload/resumable/init",
            json=init_body,
            headers=_headers(),
            timeout=60.0,
        )
        if not init_resp.is_success:
            ms = (time.perf_counter() - t0) * 1000
            return StressResult("bt_upload", False, init_resp.status_code, ms, init_resp.text[:200])

        init_data = init_resp.json()
        upload_url = str(init_data.get("upload_url") or "")
        gcs_uri = str(init_data.get("gcs_uri") or "")
        if not upload_url or not gcs_uri:
            ms = (time.perf_counter() - t0) * 1000
            return StressResult("bt_upload", False, init_resp.status_code, ms, "missing upload_url/gcs_uri")

        _upload_bytes_to_gcs(upload_url, payload)

        plot_body = _plot_bulk_body(prefix, object_name, gcs_uri)
        plot_resp = client.post(
            "/api/upload/plot/bulk",
            json=plot_body,
            headers=_headers(),
            timeout=600.0,
        )
        if not plot_resp.is_success:
            ms = (time.perf_counter() - t0) * 1000
            return StressResult("bt_upload", False, plot_resp.status_code, ms, plot_resp.text[:200])

        ms = (time.perf_counter() - t0) * 1000
        return StressResult("bt_upload", True, plot_resp.status_code, ms, None)
    except Exception as exc:
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("bt_upload", False, None, ms, str(exc))


def scenario_plot_bulk(client: httpx.Client, iteration: int) -> StressResult:
    prefix, object_name, _payload, _content_type = _pick_upload_target(iteration)
    gcs_uri = os.environ.get("STRESS_PLOT_GCS_URI", "").strip()
    if not gcs_uri:
        bucket = os.environ.get("STRESS_GCS_BUCKET", "test-bucket")
        gcs_uri = f"gs://{bucket}/{prefix}/{object_name}"
    body = _plot_bulk_body(prefix, object_name, gcs_uri)
    t0 = time.perf_counter()
    try:
        r = client.post("/api/upload/plot/bulk", json=body, headers=_headers(), timeout=600.0)
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("plot_bulk", r.is_success, r.status_code, ms, None if r.is_success else r.text[:200])
    except Exception as exc:
        ms = (time.perf_counter() - t0) * 1000
        return StressResult("plot_bulk", False, None, ms, str(exc))


SCENARIOS: dict[str, Callable[[httpx.Client, int], StressResult]] = {
    "limits": scenario_limits,
    "diff": scenario_diff,
    "resumable_init": scenario_resumable_init,
    "plot_bulk": scenario_plot_bulk,
    "plot_async": scenario_plot_bulk,
    "bt_upload": scenario_bt_upload,
}

SCENARIO_ALIASES = {
    "all": ["limits", "diff", "resumable_init", "plot_bulk"],
    "full": ["bt_upload"],
}
