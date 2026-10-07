"""Fast Postgres COPY for tbl_deliv_* via the shared Rust ingest-worker pool."""
from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

from app import ingest_config
from app.config import get_settings
from app.db_asyncpg import sqlalchemy_url_to_asyncpg_dsn
from app.services import rust_ingest_bridge

logger = logging.getLogger(__name__)

_CHUNK = 5000


def _iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    text = str(value).strip()
    return text or None


def _uuid(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _job_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "job_txn_id": _uuid(row.get("job_txn_id")),
        "trans_id": _uuid(row.get("trans_id")),
        "loc_id": _uuid(row.get("loc_id")),
        "interval_start": _iso(row.get("interval_start")),
        "payload": row.get("payload") if row.get("payload") is None else str(row.get("payload")),
        "created_by": row.get("created_by"),
    }


def _object_row(row: dict[str, Any]) -> dict[str, Any]:
    count_value = row.get("count_value")
    speed = row.get("speed")
    return {
        "trans_obj_id": _uuid(row.get("trans_obj_id")),
        "job_txn_id": _uuid(row.get("job_txn_id")),
        "entry_name": row.get("entry_name"),
        "exit_name": row.get("exit_name"),
        "movement": row.get("movement"),
        "vehicle_type_id": _uuid(row.get("vehicle_type_id")),
        "count_value": None if count_value is None else int(count_value),
        "speed": None if speed is None else float(speed),
    }


def _job_payload(
    job_trans: list[dict[str, Any]],
    objects: list[dict[str, Any]],
) -> dict[str, Any]:
    settings = get_settings()
    return {
        "format": "deliverable_copy",
        "database_url": sqlalchemy_url_to_asyncpg_dsn(settings.database_url or ""),
        "db_schema": settings.db_schema or "public",
        "job_trans": [_job_row(row) for row in job_trans],
        "objects": [_object_row(row) for row in objects],
    }


def _chunk_copy(
    job_trans_mappings: list[dict[str, Any]],
    object_mappings: list[dict[str, Any]],
) -> bool:
    if not job_trans_mappings and not object_mappings:
        return True
    if not rust_ingest_bridge.resolve_binary_path():
        return False

    objects_by_job: dict[str, list[dict[str, Any]]] = {}
    for obj in object_mappings:
        key = str(obj.get("job_txn_id") or "")
        if not key:
            continue
        objects_by_job.setdefault(key, []).append(obj)

    inserted_jobs = 0
    inserted_objects = 0
    for start in range(0, len(job_trans_mappings), _CHUNK):
        chunk_jobs = job_trans_mappings[start : start + _CHUNK]
        chunk_job_ids = {str(row.get("job_txn_id")) for row in chunk_jobs}
        chunk_objects: list[dict[str, Any]] = []
        for job_id in chunk_job_ids:
            chunk_objects.extend(objects_by_job.get(job_id, []))

        payload = _job_payload(chunk_jobs, chunk_objects)
        result = rust_ingest_bridge.submit_job_sync(payload)
        if result is None or result.get("status") != "ok":
            logger.warning(
                "Rust deliverable_copy chunk failed: %s",
                (result or {}).get("reason") or "worker unavailable",
            )
            return False
        inserted_jobs += int(result.get("job_rows") or 0)
        inserted_objects += int(result.get("object_rows") or 0)

    return inserted_jobs == len(job_trans_mappings) and inserted_objects == len(object_mappings)


def try_deliverable_fact_copy(
    job_trans_mappings: list[dict[str, Any]],
    object_mappings: list[dict[str, Any]],
) -> bool:
    """Return True when Rust copied every row; False → caller should use Python COPY."""
    if not ingest_config.DELIVERABLE_RUST_FACT_COPY_ENABLED:
        return False
    if not job_trans_mappings and not object_mappings:
        return True
    try:
        return _chunk_copy(job_trans_mappings, object_mappings)
    except Exception:
        logger.warning("Rust deliverable_copy raised; falling back to Python", exc_info=True)
        return False
