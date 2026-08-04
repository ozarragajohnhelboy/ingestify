"""TRJ-specific wrapper over the shared Rust ingest sidecar (structured-CBOR
TRJ only). See `app/services/rust_ingest_bridge.py` for process lifecycle —
this module only builds/interprets the `format: "trj"` job.

Fully additive: when disabled, unavailable, or when a file isn't in the
format the Rust binary supports, `ingest_file_via_rust` returns ``None`` and
the caller (`app/trj/ingestify/jobs.py`) falls back to the existing Python
parse+publish path unchanged. See `backend/rust-ingest/README.md` for the
job/result JSON contract and the scope of what the Rust engine handles.
"""
from __future__ import annotations

import logging
import os
import tempfile
import uuid
from typing import Any

from app import ingest_config
from app.config import get_settings
from app.db_asyncpg import sqlalchemy_url_to_asyncpg_dsn
from app.services import rust_ingest_bridge

logger = logging.getLogger(__name__)


def is_rust_ingest_enabled() -> bool:
    return bool(ingest_config.TRJ_RUST_INGEST_ENABLED and rust_ingest_bridge.resolve_binary_path())


async def stop_rust_pool() -> None:
    """Best-effort shutdown hook — stops the pool shared with BT/MetroCount too."""
    await rust_ingest_bridge.stop_pool()


def _build_job_payload(
    *,
    bucket: str = "",
    object_name: str = "",
    raw_path: str | None = None,
    filename: str,
    trans_id: uuid.UUID,
    parent_trans_id: uuid.UUID | None,
    created_by: str,
    loc_id: uuid.UUID | None,
    loc_ids_by_zone: dict[int, uuid.UUID | None] | None,
    proj_id: uuid.UUID | None,
    project_code: str | None,
) -> dict[str, Any]:
    settings = get_settings()
    dsn = sqlalchemy_url_to_asyncpg_dsn(settings.database_url or "")
    payload: dict[str, Any] = {
        "format": "trj",
        "database_url": dsn,
        "db_schema": settings.db_schema or "public",
        "filename": filename,
        "trans_id": str(trans_id),
        "parent_trans_id": str(parent_trans_id) if parent_trans_id else None,
        "created_by": created_by,
        "loc_id": str(loc_id) if loc_id else None,
        "loc_ids_by_zone": {
            str(zone_index): (str(value) if value else None)
            for zone_index, value in (loc_ids_by_zone or {}).items()
        },
        "proj_id": str(proj_id) if proj_id else None,
        "project_code": project_code,
    }
    if raw_path:
        payload["raw_path"] = raw_path
    else:
        payload["bucket"] = bucket
        payload["object_name"] = object_name
    return payload


async def ingest_file_via_rust(
    *,
    bucket: str,
    object_name: str,
    filename: str,
    trans_id: uuid.UUID,
    parent_trans_id: uuid.UUID | None,
    created_by: str,
    loc_id: uuid.UUID | None,
    loc_ids_by_zone: dict[int, uuid.UUID | None] | None,
    proj_id: uuid.UUID | None,
    project_code: str | None,
) -> dict[str, Any] | None:
    """Try the Rust worker pool for one file. Returns ``None`` to signal "fall back to Python"."""
    if not is_rust_ingest_enabled():
        return None

    job_payload = _build_job_payload(
        bucket=bucket,
        object_name=object_name,
        filename=filename,
        trans_id=trans_id,
        parent_trans_id=parent_trans_id,
        created_by=created_by,
        loc_id=loc_id,
        loc_ids_by_zone=loc_ids_by_zone,
        proj_id=proj_id,
        project_code=project_code,
    )
    result = await rust_ingest_bridge.submit_job(job_payload)
    if result is None:
        return None

    status = result.get("status")
    if status == "ok":
        return {
            "trans_id": result["trans_id"],
            "header_rows": int(result.get("header_rows") or 0),
            "job_rows": int(result.get("job_rows") or 0),
            "object_rows": int(result.get("object_rows") or 0),
            "engine": "rust",
        }
    if status == "unsupported":
        logger.info("Rust TRJ ingest skipped %s (unsupported format): %s", object_name, result.get("reason"))
        return None

    logger.warning("Rust TRJ ingest failed for %s, falling back to Python: %s", object_name, result.get("reason"))
    return None


async def ingest_bytes_via_rust(
    *,
    file_bytes: bytes,
    filename: str,
    trans_id: uuid.UUID,
    parent_trans_id: uuid.UUID | None,
    created_by: str,
    loc_id: uuid.UUID | None,
    loc_ids_by_zone: dict[int, uuid.UUID | None] | None,
    proj_id: uuid.UUID | None,
    project_code: str | None,
) -> dict[str, Any] | None:
    """Try the Rust worker for local TRJ bytes (structured-CBOR only)."""
    if not is_rust_ingest_enabled() or not file_bytes:
        return None

    fd, raw_path = tempfile.mkstemp(prefix="trj-rust-", suffix=".trj")
    os.close(fd)
    try:
        with open(raw_path, "wb") as handle:
            handle.write(file_bytes)
        job_payload = _build_job_payload(
            raw_path=raw_path,
            filename=filename,
            trans_id=trans_id,
            parent_trans_id=parent_trans_id,
            created_by=created_by,
            loc_id=loc_id,
            loc_ids_by_zone=loc_ids_by_zone,
            proj_id=proj_id,
            project_code=project_code,
        )
        result = await rust_ingest_bridge.submit_job(job_payload)
    finally:
        try:
            os.unlink(raw_path)
        except OSError:
            pass

    if result is None:
        return None

    status = result.get("status")
    if status == "ok":
        return {
            "trans_id": result["trans_id"],
            "header_rows": int(result.get("header_rows") or 0),
            "job_rows": int(result.get("job_rows") or 0),
            "object_rows": int(result.get("object_rows") or 0),
            "engine": "rust",
        }
    if status == "unsupported":
        logger.info("Rust TRJ ingest skipped %s (unsupported format): %s", filename, result.get("reason"))
        return None

    logger.warning("Rust TRJ ingest failed for %s, falling back to Python: %s", filename, result.get("reason"))
    return None
