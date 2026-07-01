#!/usr/bin/env python3
"""Convert other-team transaction + trajectory CSV exports to JSON test fixtures.

The sample folder uses:
  studio_results_* (1).csv  — transaction header rows
  studio_results_* (2).csv  — trajectory rows

Example:
  python scripts/csv_to_json_export.py \\
    --transactions-csv ../sample-csv-other-team/studio_results_20260615_2131\\ \\(1\\).csv \\
    --trajectories-csv ../sample-csv-other-team/studio_results_20260615_2131\\ \\(2\\).csv \\
    --transaction-id 488305cb-9687-4dd8-8b6b-56b9c93a1535 \\
    --output tests/gcs_events/fixtures/sample_external_export.json
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

_BACKEND = Path(__file__).resolve().parents[1]
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))


def _read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def _coerce_float(value: str) -> float | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _coerce_int(value: str) -> int | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        return int(text)
    except ValueError:
        return None


def _build_chunks(
    trajectories: list[dict[str, object]],
    *,
    transaction_id: str,
    received_at: str | None,
) -> list[dict[str, object]]:
    by_chunk: dict[int, list[dict[str, object]]] = defaultdict(list)
    for row in trajectories:
        chunk_index = int(row.get("chunk_index") or 0)
        by_chunk[chunk_index].append(row)

    chunks: list[dict[str, object]] = []
    for chunk_index in sorted(by_chunk):
        rows = by_chunk[chunk_index]
        payload = json.dumps(rows, sort_keys=True, default=str).encode("utf-8")
        chunks.append(
            {
                "transaction_id": transaction_id,
                "chunk_index": chunk_index,
                "object_count": len(rows),
                "payload_sha256": hashlib.sha256(payload).hexdigest(),
                "received_at": received_at,
            }
        )
    return chunks


def build_export_document(
    transaction_row: dict[str, str],
    trajectory_rows: list[dict[str, str]],
) -> dict[str, object]:
    transaction_id = (transaction_row.get("transaction_id") or "").strip()
    trajectories: list[dict[str, object]] = []
    for index, row in enumerate(trajectory_rows, start=1):
        trajectories.append(
            {
                "transaction_id": transaction_id,
                "trajectory_id": (row.get("trajectory_id") or "").strip() or str(index),
                "class_code": (row.get("class_code") or "").strip() or None,
                "entry_time": (row.get("entry_time") or "").strip() or None,
                "exit_time": (row.get("exit_time") or "").strip() or None,
                "speed": _coerce_float(row.get("speed") or ""),
                "entry_code": (row.get("entry_code") or "").strip() or None,
                "exit_code": (row.get("exit_code") or "").strip() or None,
                "chunk_index": _coerce_int(row.get("chunk_index") or "") or 0,
            }
        )

    transaction = {key: (value.strip() if isinstance(value, str) else value) for key, value in transaction_row.items()}
    chunks = _build_chunks(
        trajectories,
        transaction_id=transaction_id,
        received_at=(transaction_row.get("received_at") or "").strip() or None,
    )
    return {
        "transaction": transaction,
        "chunks": chunks,
        "trajectories": trajectories,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "csv_to_json_export",
    }


def convert_csv_pair(
    *,
    transactions_csv: Path,
    trajectories_csv: Path,
    transaction_id: str | None = None,
) -> list[dict[str, object]]:
    transactions = _read_csv(transactions_csv)
    trajectories = _read_csv(trajectories_csv)

    trajectories_by_tx: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in trajectories:
        tx_id = (row.get("transaction_id") or "").strip()
        if tx_id:
            trajectories_by_tx[tx_id].append(row)

    documents: list[dict[str, object]] = []
    for tx_row in transactions:
        tx_id = (tx_row.get("transaction_id") or "").strip()
        if not tx_id:
            continue
        if transaction_id and tx_id != transaction_id:
            continue
        traj_rows = trajectories_by_tx.get(tx_id, [])
        if not traj_rows:
            continue
        documents.append(build_export_document(tx_row, traj_rows))
    return documents


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert other-team CSV exports to JSON fixtures")
    parser.add_argument("--transactions-csv", required=True, type=Path)
    parser.add_argument("--trajectories-csv", required=True, type=Path)
    parser.add_argument(
        "--transaction-id",
        help="Export only one transaction (recommended for small test fixtures)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="Write one JSON document. Requires --transaction-id when multiple transactions match.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="Write one JSON file per transaction_id into this directory",
    )
    args = parser.parse_args()

    documents = convert_csv_pair(
        transactions_csv=args.transactions_csv,
        trajectories_csv=args.trajectories_csv,
        transaction_id=(args.transaction_id or "").strip() or None,
    )
    if not documents:
        raise SystemExit("No matching transaction + trajectory rows found.")

    if args.output_dir:
        args.output_dir.mkdir(parents=True, exist_ok=True)
        for doc in documents:
            tx_id = str(doc["transaction"]["transaction_id"])
            out_path = args.output_dir / f"{tx_id}.json"
            out_path.write_text(json.dumps(doc, indent=2), encoding="utf-8")
            print(f"Wrote {out_path} ({len(doc['trajectories'])} trajectories)")
        return

    if len(documents) > 1 and not args.output:
        raise SystemExit(
            f"Found {len(documents)} transactions. Use --transaction-id and --output, or --output-dir."
        )

    doc = documents[0]
    payload = json.dumps(doc, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(payload, encoding="utf-8")
        print(f"Wrote {args.output} ({len(doc['trajectories'])} trajectories)")
    else:
        print(payload)


if __name__ == "__main__":
    main()
