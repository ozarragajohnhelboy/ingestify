#!/usr/bin/env python3
"""End-to-end test: upload sample_external_export.json to GCS, then POST Pub/Sub push.

Uses the CSV-derived fixture:
  tests/gcs_events/fixtures/sample_external_export.json

Prerequisites:
  1. .env with DATABASE_URL, GCS_BUCKET_NAME, GCS credentials
  2. pubsub-worker running:
       docker compose --profile pubsub up pubsub-worker

Example (WSL, worker on host port 8001):
  docker compose run --rm --no-deps \\
    -v "$(pwd)/backend:/app" \\
    backend python scripts/test_json_export_push_e2e.py \\
    --push-url http://pubsub-worker:8001/api/gcs-events/pubsub/push

  # If pubsub-worker publishes port 8001 to the host (WSL/Linux):
  docker compose run --rm --no-deps \\
    -v "$(pwd)/backend:/app" \\
    --network host \\
    backend python scripts/test_json_export_push_e2e.py \\
    --push-url http://127.0.0.1:8001/api/gcs-events/pubsub/push
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import httpx

_BACKEND = Path(__file__).resolve().parents[1]
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

DEFAULT_JSON = _BACKEND / "tests/gcs_events/fixtures/sample_external_export.json"
DEFAULT_OBJECT = "moved-from-storage/test/test/exports/sample_external_export.json"
DEFAULT_PUSH_URL = "http://pubsub-worker:8001/api/gcs-events/pubsub/push"


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Upload sample_external_export.json and replay Pub/Sub push",
    )
    parser.add_argument(
        "--json",
        type=Path,
        default=DEFAULT_JSON,
        help="Local JSON export file (from csv_to_json_export.py)",
    )
    parser.add_argument(
        "--object-name",
        default=DEFAULT_OBJECT,
        help="GCS object path for upload + notification",
    )
    parser.add_argument(
        "--push-url",
        default=DEFAULT_PUSH_URL,
        help="Pub/Sub push REST endpoint",
    )
    parser.add_argument(
        "--skip-upload",
        action="store_true",
        help="Skip GCS upload (file already in bucket)",
    )
    args = parser.parse_args()

    from app.config import get_settings
    from app.gcs_events.router import envelope_from_gcs_notification_dict
    from app.services.gcs_client import upload_blob

    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    if not bucket:
        raise SystemExit("Set GCS_BUCKET_NAME in .env")

    json_path = args.json
    if not json_path.is_file():
        raise SystemExit(f"JSON fixture not found: {json_path}")

    file_bytes = json_path.read_bytes()
    object_name = args.object_name.replace("\\", "/").strip("/")

    if not args.skip_upload:
        print(f"Uploading gs://{bucket}/{object_name} ({len(file_bytes)} bytes)...")
        uri = upload_blob(
            bucket,
            object_name,
            file_bytes,
            content_type="application/json",
            for_bt_upload=False,
        )
        print(f"Uploaded: {uri}")
    else:
        print(f"Skipping upload — assuming gs://{bucket}/{object_name} exists")

    notification = {
        "kind": "storage#object",
        "name": object_name,
        "bucket": bucket,
        "contentType": "application/json",
        "size": str(len(file_bytes)),
        "etag": "sample-external-export-e2e",
    }
    envelope = envelope_from_gcs_notification_dict(notification).model_dump(by_alias=True)

    print(f"POST {args.push_url}")
    response = httpx.post(args.push_url, json=envelope, timeout=600.0)
    print(f"HTTP {response.status_code}")
    try:
        print(json.dumps(response.json(), indent=2))
    except Exception:
        print(response.text)

    if response.is_success:
        body = response.json()
        detail = str(body.get("detail") or "")
        if detail.startswith("json_ingested"):
            print("\nOK — plotted to tbl_job_trans. Verify:")
            print("  SELECT COUNT(*) FROM tbl_job_trans WHERE created_by = 'gcs_json_export_ingest';")
        elif detail.startswith("json_skipped"):
            print("\nSkipped (already ingested). Re-run after deleting dim_job_trans row or use new transaction_id in JSON.")

    raise SystemExit(0 if response.is_success else 1)


if __name__ == "__main__":
    main()
