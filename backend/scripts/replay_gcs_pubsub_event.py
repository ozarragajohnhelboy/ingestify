#!/usr/bin/env python3
"""Replay a GCS notification JSON locally (no Pub/Sub required).

Examples:
  # Decode + print parsed event only (dry run):
  python scripts/replay_gcs_pubsub_event.py --notification sample_gcs_notification.json --dry-run

  # Full ingest (needs DATABASE_URL + GCS access):
  python scripts/replay_gcs_pubsub_event.py --notification sample_gcs_notification.json
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

_BACKEND = Path(__file__).resolve().parents[1]
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))


def _load_notification_bytes(path: Path) -> bytes:
    raw = path.read_text(encoding="utf-8")
    payload = json.loads(raw)
    if isinstance(payload, dict) and "message" in payload:
        from app.gcs_events.models import decode_pubsub_envelope

        notification = decode_pubsub_envelope(payload)
        return json.dumps(notification.model_dump(by_alias=True)).encode("utf-8")
    return raw.encode("utf-8")


async def _run(args: argparse.Namespace) -> int:
    from app.gcs_events.models import decode_gcs_notification_bytes, notification_to_trj_event
    from app.gcs_events.path_parser import parse_trj_path
    from app.gcs_events.runtime import start_worker_runtime, stop_worker_runtime
    from app.gcs_events.trj_handler import ingest_trj_from_gcs_event, try_build_trj_event_from_notification_bytes

    data = _load_notification_bytes(Path(args.notification))
    if args.dry_run:
        notification = decode_gcs_notification_bytes(data)
        parsed = parse_trj_path(notification.name)
        if parsed is None:
            print("Not a plottable TRJ path:", notification.name)
            return 1
        event = notification_to_trj_event(
            notification,
            project_id=parsed.project_id,
            location_id=parsed.location_id,
        )
        print(json.dumps(event.model_dump(), indent=2))
        return 0

    event = try_build_trj_event_from_notification_bytes(data)
    if event is None:
        print("Not a plottable TRJ path — nothing to ingest.")
        return 1

    runtime = start_worker_runtime()
    try:
        result = await ingest_trj_from_gcs_event(event, runtime=runtime)
    finally:
        stop_worker_runtime()

    print(json.dumps(result.model_dump(), indent=2))
    return 0 if result.ingested or result.skipped else 2


def main() -> None:
    parser = argparse.ArgumentParser(description="Replay a GCS Pub/Sub TRJ notification locally")
    parser.add_argument(
        "--notification",
        required=True,
        help="Path to GCS notification JSON or Pub/Sub push envelope JSON",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Parse and print GcsTrjIngestEvent only (no DB/GCS ingest)",
    )
    args = parser.parse_args()
    raise SystemExit(asyncio.run(_run(args)))


if __name__ == "__main__":
    main()
