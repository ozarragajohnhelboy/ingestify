#!/usr/bin/env python3
"""Stream-write a large external JSON export for load testing.

Example:
  python scripts/generate_large_json_export.py \\
    --count 200000 \\
    --output /tmp/export_200k.json
"""
from __future__ import annotations

import argparse
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path


def stream_large_json_export(
    output: Path,
    *,
    trajectory_count: int,
    transaction_id: str | None = None,
    project_id: str = "load-test",
    location_id: str = "001",
) -> dict[str, object]:
    if trajectory_count < 1:
        raise ValueError("trajectory_count must be >= 1")

    tx_id = (transaction_id or str(uuid.uuid4())).strip()
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"

    transaction = {
        "transaction_id": tx_id,
        "instance_id": str(uuid.uuid4()),
        "location_id": location_id,
        "project_id": project_id,
        "storage_path": f"/load-test/{tx_id}",
        "export_type": "raw",
        "export_version": "v1",
        "created_at": now,
        "survey_start": "2026-04-12T16:20:01Z",
        "survey_end": "2026-04-12T18:20:01Z",
        "duration_hours": "2.000",
        "received_at": now,
        "source_service_account_email": "load-test@example.com",
        "chunk_count": "1",
        "status": "stored",
    }

    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write('{"transaction":')
        json.dump(transaction, handle, separators=(",", ":"))
        handle.write(',"chunks":[], "trajectories":[')

        for index in range(trajectory_count):
            if index:
                handle.write(",")
            trajectory = {
                "transaction_id": tx_id,
                "trajectory_id": f"{index:08d}-load-test-0000-0000-000000000001",
                "class_code": "FHWA2",
                "entry_time": "2026-04-12T16:20:02.68Z",
                "exit_time": "2026-04-12T16:20:03.2Z",
                "speed": 0.0,
                "entry_code": "W",
                "exit_code": "E",
                "chunk_index": 0,
            }
            json.dump(trajectory, handle, separators=(",", ":"))

        handle.write("]}")

    size_bytes = output.stat().st_size
    return {
        "transaction_id": tx_id,
        "project_id": project_id,
        "location_id": location_id,
        "trajectory_count": trajectory_count,
        "output": str(output),
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024 * 1024), 2),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate large JSON export for load testing")
    parser.add_argument("--count", type=int, default=200_000, help="Number of trajectories")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("/tmp/export_large.json"),
        help="Output JSON file path",
    )
    parser.add_argument("--transaction-id", help="Fixed transaction_id (default: random UUID)")
    parser.add_argument("--project-id", default="load-test")
    parser.add_argument("--location-id", default="001")
    args = parser.parse_args()

    meta = stream_large_json_export(
        args.output,
        trajectory_count=args.count,
        transaction_id=args.transaction_id,
        project_id=args.project_id,
        location_id=args.location_id,
    )
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
