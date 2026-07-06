#!/usr/bin/env python3
"""Replay a local JSON export file into tbl_job_trans (no Pub/Sub required).

Examples:
  # Validate only:
  python scripts/replay_json_export.py \\
    --json tests/gcs_events/fixtures/sample_external_export.json \\
    --dry-run

  # Plot to DB (needs DATABASE_URL):
  python scripts/replay_json_export.py \\
    --json tests/gcs_events/fixtures/sample_external_export.json \\
    --object-name moved-from-storage/test/test/exports/sample_external_export.json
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


async def _run(args: argparse.Namespace) -> int:
    from app.gcs_events.json_export.models import parse_export_document_bytes
    from app.gcs_events.json_export.mapper import build_job_and_object_copies
    from app.gcs_events.json_export.handler import ingest_json_export_from_bytes
    from app.gcs_events.runtime import start_worker_runtime, stop_worker_runtime

    json_path = Path(args.json)
    data = json_path.read_bytes()
    document = parse_export_document_bytes(data)

    if args.dry_run:
        parents, children = build_job_and_object_copies(
            document,
            trans_id=__import__("uuid").UUID(document.transaction.transaction_id),
            loc_id=None,
            created_by="dry_run",
        )
        print(
            json.dumps(
                {
                    "transaction_id": document.transaction.transaction_id,
                    "project_id": document.transaction.project_id,
                    "location_id": document.transaction.location_id,
                    "trajectory_count": len(document.trajectories),
                    "tbl_job_trans_rows": len(parents),
                    "tbl_trans_object_rows": len(children),
                    "sample_parent_movement": children[0].movement if children else None,
                },
                indent=2,
            )
        )
        return 0

    object_name = (args.object_name or document.transaction.storage_path or json_path.name).strip()
    runtime = start_worker_runtime()
    try:
        result = await ingest_json_export_from_bytes(
            data,
            runtime=runtime,
            object_name=object_name,
        )
    finally:
        stop_worker_runtime()

    print(json.dumps(result.model_dump(), indent=2))
    return 0 if result.ingested or result.skipped else 2


def main() -> None:
    parser = argparse.ArgumentParser(description="Replay external JSON export into the database")
    parser.add_argument("--json", required=True, type=Path, help="Path to JSON export document")
    parser.add_argument(
        "--object-name",
        help="Value stored in dim_job_trans.file_name (defaults to storage_path or file name)",
    )
    parser.add_argument("--dry-run", action="store_true", help="Parse + map only; no DB writes")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(_run(args)))


if __name__ == "__main__":
    main()
