"""MetroCount bulk ingest orchestration — ingestify InsertPubSub (TRJ/BT-aligned)."""
from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any, Literal

from app import ingest_config
from app.db import get_session_factory
from app.metrocount.mc_jobs import process_metrocount_payload
from app.trj.ingestify.runtime import IngestifyRuntime, get_ingestify_runtime

logger = logging.getLogger(__name__)


async def process_metrocount_bulk_async(
    *,
    files: list[tuple[str, bytes]],
    project_ref: str | None = None,
    movement_dir_1: Literal["NT", "ST", "ET", "WT"] | None = None,
    movement_dir_2: Literal["NT", "ST", "ET", "WT"] | None = None,
    movement_override: Literal["NT", "ST", "ET", "WT"] | None = None,
    created_by: str | None = None,
    request_id: str = "",
    runtime: IngestifyRuntime | None = None,
    force_new_version: bool = False,
) -> dict[str, Any]:
    if not files:
        return {"total_files": 0, "processed_files": 0, "total_inserted": 0, "files": []}

    runtime = runtime or get_ingestify_runtime()
    _ = runtime  # pubsub resolved inside process_metrocount_payload via get_ingestify_runtime()
    session_factory = get_session_factory()
    if session_factory is None:
        return {
            "total_files": len(files),
            "processed_files": 0,
            "total_inserted": 0,
            "files": [
                {
                    "kind": "volume",
                    "source_file": name,
                    "site_name": Path(name).stem,
                    "row_count": 0,
                    "meta": {},
                    "rows": [],
                    "db_saved": False,
                    "duplicate_skipped": False,
                    "inserted_count": 0,
                    "error": "DB not configured",
                }
                for name, _payload in files
            ],
        }

    # Serialize ingest when forcing new versions so concurrent sessions cannot
    # observe half-committed rows and treat another queued file as unchanged.
    ingest_concurrency = 1 if force_new_version else max(1, int(ingest_config.INGEST_CONCURRENCY))
    sem = asyncio.Semaphore(ingest_concurrency)
    result_lock = asyncio.Lock()
    file_results: list[dict[str, Any]] = []

    async def _process_one(file_name: str, payload: bytes) -> None:
        async with sem:
            try:
                def _run() -> dict[str, Any]:
                    with session_factory() as session:
                        result = process_metrocount_payload(
                            session,
                            filename=file_name,
                            payload=payload,
                            project_ref=project_ref,
                            movement_dir_1=movement_dir_1,
                            movement_dir_2=movement_dir_2,
                            movement_override=movement_override,
                            request_id=request_id,
                            created_by=created_by,
                            force_new_version=force_new_version,
                        )
                        session.commit()
                        return result

                result = await asyncio.to_thread(_run)
                row = _result_to_bulk_file(file_name, result)
            except Exception as exc:
                logger.exception("MetroCount ingest failed for %s", file_name)
                row = {
                    "kind": "volume",
                    "source_file": file_name,
                    "site_name": Path(file_name).stem,
                    "row_count": 0,
                    "meta": {},
                    "rows": [],
                    "db_saved": False,
                    "duplicate_skipped": False,
                    "inserted_count": 0,
                    "error": str(exc),
                }
            async with result_lock:
                file_results.append(row)

    await asyncio.gather(*(_process_one(name, payload) for name, payload in files))

    processed = sum(1 for row in file_results if row.get("db_saved") or row.get("duplicate_skipped"))
    total_inserted = sum(int(row.get("inserted_count") or 0) for row in file_results)
    return {
        "total_files": len(file_results),
        "processed_files": processed,
        "total_inserted": total_inserted,
        "files": file_results,
    }


def _result_to_bulk_file(file_name: str, result: dict[str, Any]) -> dict[str, Any]:
    return {
        "kind": result.get("kind") or "volume",
        "source_file": file_name,
        "site_name": result.get("site_name") or Path(file_name).stem,
        "row_count": len(result.get("rows") or []),
        "meta": result.get("meta") or {},
        "rows": result.get("rows") or [],
        "db_saved": bool(result.get("db_saved")),
        "duplicate_skipped": bool(result.get("duplicate_skipped")),
        "inserted_count": int(result.get("inserted_count") or 0),
        "run_trans_id": result.get("run_trans_id"),
        "source_trans_id": result.get("source_trans_id"),
        "existing_trans_id": result.get("existing_trans_id"),
        "overwritten": bool(result.get("overwritten")),
        "validation_report": result.get("validation_report"),
        "project_code": result.get("project_code"),
        "loc_index": result.get("loc_index"),
        "loc_id": result.get("loc_id"),
    }


def process_metrocount_bulk(**kwargs: Any) -> dict[str, Any]:
    return asyncio.run(process_metrocount_bulk_async(**kwargs))
