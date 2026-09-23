"""Ask Rust to COPY finished rows into Postgres (BT / MetroCount / some TRJ).

Python parses the file and builds the row objects. This module sends those
rows to the Rust worker, which writes them with a fast binary COPY.

If the worker is missing or fails, we raise — fact rows are Rust-only now.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from app.config import get_settings
from app.db import json_dumps_db
from app.db_asyncpg import sqlalchemy_url_to_asyncpg_dsn
from app.services import rust_ingest_bridge
from app.trj.ingestify.copy_models import TblJobTransCopy, TblTransObject

logger = logging.getLogger(__name__)


def _json_or_passthrough(value: Any) -> str | None:
    """Match asyncpg_db_worker TEXT coercion: dict/list → json.dumps, str passthrough."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return json_dumps_db(value)


def _object_payload(child: TblTransObject) -> dict[str, Any]:
    return {
        "entry_name": child.entry_name,
        "exit_name": child.exit_name,
        "movement": child.movement,
        "confidence_value": child.confidence_value,
        "types": _json_or_passthrough(child.types),
        "vehicle_type_id": str(child.vehicle_type_id) if child.vehicle_type_id else None,
        "count_value": child.count_value,
        "speed": child.speed,
    }


def _parent_payload(parent: TblJobTransCopy, children: list[TblTransObject]) -> dict[str, Any]:
    return {
        "id": str(parent.job_txn_id),
        "trans_id": str(parent.trans_id) if parent.trans_id else None,
        "loc_id": str(parent.loc_id) if parent.loc_id else None,
        "zone_index": parent.zone_index,
        "trajectory_index": parent.trajectory_index,
        "sequence_index": parent.sequence_index,
        "start_frame": parent.start_frame,
        "end_frame": parent.end_frame,
        "lane": parent.lane,
        "track_points_count": parent.track_points_count,
        "wheel_records_count": parent.wheel_records_count,
        "interval_start": parent.interval_start.isoformat() if parent.interval_start else None,
        "payload": _json_or_passthrough(parent.payload),
        "created_by": parent.created_by,
        "objects": [_object_payload(child) for child in children],
    }


def _group_children(
    parents: list[TblJobTransCopy],
    children: list[TblTransObject],
) -> list[tuple[TblJobTransCopy, list[TblTransObject]]]:
    """Group children by job_txn_id so TRJ type-split (1:N) is preserved.

    BT/MC pass 1:1 zip-equivalent lists; TRJ materialize flattens N children
    after M parents — never zip them pairwise.
    """
    by_job: dict[str, list[TblTransObject]] = {}
    for child in children:
        key = str(child.job_txn_id)
        by_job.setdefault(key, []).append(child)

    grouped: list[tuple[TblJobTransCopy, list[TblTransObject]]] = []
    for parent in parents:
        key = str(parent.job_txn_id)
        objs = by_job.get(key) or list(parent.trans_objects)
        if not objs:
            raise ValueError(f"row_copy parent {key} has no tbl_trans_object children")
        grouped.append((parent, objs))
    return grouped


def _job_payload(
    parents: list[TblJobTransCopy],
    children: list[TblTransObject],
) -> dict[str, Any]:
    settings = get_settings()
    grouped = _group_children(parents, children)
    return {
        "format": "row_copy",
        "database_url": sqlalchemy_url_to_asyncpg_dsn(settings.database_url or ""),
        "db_schema": settings.db_schema or "public",
        "trans_id": str(parents[0].trans_id),
        "rows": [_parent_payload(parent, objs) for parent, objs in grouped],
    }


def _rows_from_result(result: dict[str, Any] | None) -> int:
    if result is None:
        raise RuntimeError("Rust ingest-worker pool unavailable for row_copy")
    status = result.get("status")
    if status == "ok":
        return int(result.get("job_rows") or 0)
    raise RuntimeError(f"Rust row_copy failed: {result.get('reason') or status}")


def _require_rust_binary() -> None:
    if not rust_ingest_bridge.resolve_binary_path():
        raise RuntimeError(
            "Rust ingest-worker binary not available (set RUST_INGEST_BIN). "
            "Raw-file fact rows are written only by Rust — rebuild the backend image."
        )


def rust_row_copy(
    *,
    parents: list[TblJobTransCopy],
    children: list[TblTransObject],
) -> int:
    """COPY fact rows via Rust. Raises if the sidecar is unavailable or fails."""
    if not parents:
        return 0
    _require_rust_binary()
    return _rows_from_result(rust_ingest_bridge.submit_job_sync(_job_payload(parents, children)))


async def rust_row_copy_async(
    *,
    parents: list[TblJobTransCopy],
    children: list[TblTransObject],
) -> int:
    """Same COPY as rust_row_copy, awaited on the app loop so several workers run at once."""
    if not parents:
        return 0
    _require_rust_binary()
    return _rows_from_result(await rust_ingest_bridge.submit_job(_job_payload(parents, children)))
