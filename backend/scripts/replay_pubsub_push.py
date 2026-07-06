#!/usr/bin/env python3
"""POST a GCS notification to the local Pub/Sub push REST endpoint.

Examples:
  # Start worker first:
  #   docker compose --profile pubsub up pubsub-worker

  # JSON export from CSV (recommended):
  python scripts/replay_pubsub_push.py \\
    --notification tests/gcs_events/fixtures/sample_json_gcs_notification.json

  # Full e2e (upload sample_external_export.json to GCS + push):
  python scripts/test_json_export_push_e2e.py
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


def main() -> None:
    parser = argparse.ArgumentParser(description="Replay a Pub/Sub push POST locally")
    parser.add_argument(
        "--url",
        default="http://127.0.0.1:8001/api/gcs-events/pubsub/push",
        help="Pub/Sub push endpoint URL",
    )
    parser.add_argument(
        "--notification",
        required=True,
        type=Path,
        help="GCS OBJECT_FINALIZE JSON or full Pub/Sub push envelope",
    )
    args = parser.parse_args()

    from app.gcs_events.router import envelope_from_gcs_notification_dict

    raw = json.loads(args.notification.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and "message" in raw:
        envelope = raw
    else:
        envelope = envelope_from_gcs_notification_dict(raw).model_dump(by_alias=True)

    response = httpx.post(args.url, json=envelope, timeout=600.0)
    print(response.status_code)
    print(response.text)
    raise SystemExit(0 if response.is_success else 1)


if __name__ == "__main__":
    main()
