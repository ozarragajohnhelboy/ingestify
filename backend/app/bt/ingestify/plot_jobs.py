"""BT bulk plot orchestration — ingestify InsertPubSub (TRJ-aligned)."""
from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path
from typing import Any

from app import ingest_config
from app.bt.bt_paths import classify_bt_plot_path
from app.bt.bt_persist import (
    BtPlotBatchContext,
    plot_csv_file_mappings,
    plot_kmz_locations,
    plot_locations_list,
    run_bt_loc_id_backfill_silent,
)
from app.bt.bt_upload_validate import decode_validation_b64
from app.bt.ingestify.csv_publish import publish_bt_csv_batch
from app.config import get_settings
from app.db import get_engine, get_session_factory
from app.services.gcs_client import download_blob_bytes
from app.trj.ingestify.runtime import IngestifyRuntime, get_ingestify_runtime

logger = logging.getLogger(__name__)
settings = get_settings()


def _resolve_file_bytes(
    *,
    gcs_uri: str,
    object_name: str,
    content_b64: str | None,
) -> tuple[bytes | None, str | None]:
    if content_b64:
        try:
            return decode_validation_b64(content_b64), None
        except ValueError as exc:
            return None, str(exc)

    bucket_name = settings.gcs_bucket_name
    gcs_prefix = f"gs://{bucket_name}/"
    if not gcs_uri.startswith(gcs_prefix):
        return None, f"gcs_uri bucket mismatch (expected {gcs_prefix})"
    blob_name = gcs_uri[len(gcs_prefix) :]
    try:
        return download_blob_bytes(bucket_name, blob_name, for_bt_upload=True), None
    except Exception as exc:
        return None, f"GCS download failed: {exc}"


def _persist_csv_files_batch(
    csv_tasks: list[tuple[bytes, str]],
    *,
    destination_prefix: str,
    created_by: str | None,
    batch_ctx: BtPlotBatchContext,
) -> list[tuple[dict[str, Any], list[dict[str, Any]]]]:
    """One DB session + commit for all CSV mappings in a plot chunk."""
    session_factory = get_session_factory()
    if session_factory is None:
        missing = [
            (
                {
                    "object_name": object_name,
                    "plot_type": "csv",
                    "plotted": False,
                    "rows_inserted": 0,
                    "skipped_reason": "DB not configured",
                },
                [],
            )
            for _, object_name in csv_tasks
        ]
        return missing

    results: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []
    with session_factory() as session:
        for file_bytes, object_name in csv_tasks:
            filename = Path(object_name).name
            try:
                outcome, batch = plot_csv_file_mappings(
                    session,
                    file_bytes,
                    filename,
                    object_name,
                    destination_prefix,
                    created_by=created_by,
                    batch_ctx=batch_ctx,
                )
                results.append(
                    ({"object_name": object_name, "plot_type": "csv", **outcome}, batch)
                )
            except Exception as exc:
                logger.exception("bt_plot csv failed for %s", object_name)
                results.append(
                    (
                        {
                            "object_name": object_name,
                            "plot_type": "csv",
                            "plotted": False,
                            "rows_inserted": 0,
                            "skipped_reason": str(exc),
                        },
                        [],
                    )
                )
        session.commit()
    return results


async def execute_bt_plot_bulk_async(
    *,
    items: list[dict[str, Any]],
    destination_prefix: str = "",
    plot_project_code: str | None = None,
    created_by: str | None = None,
    runtime: IngestifyRuntime | None = None,
    run_loc_backfill: bool = True,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    if not items:
        return {
            "total_files": 0,
            "plotted": 0,
            "failed": 0,
            "total_inserted": 0,
            "files": [],
            "duration_ms": 0,
            "fast_path": True,
        }

    if get_engine() is None:
        return {
            "total_files": len(items),
            "plotted": 0,
            "failed": len(items),
            "total_inserted": 0,
            "files": [
                {
                    "object_name": str(item.get("object_name") or "unknown"),
                    "plotted": False,
                    "rows_inserted": 0,
                    "skipped_reason": "DB not configured",
                }
                for item in items
            ],
            "duration_ms": int((time.perf_counter() - t0) * 1000),
            "fast_path": True,
        }

    runtime = runtime or get_ingestify_runtime()
    pubsub = runtime.pubsub
    selection_names = [str(item.get("object_name") or "") for item in items if item.get("object_name")]
    file_results: list[dict[str, Any]] = []
    gcs_sem = asyncio.Semaphore(max(1, int(ingest_config.BT_PLOT_GCS_CONCURRENCY)))
    batch_ctx = BtPlotBatchContext()

    pending: list[tuple[dict[str, Any], str, str, str]] = []
    for item in items:
        object_name = str(item.get("object_name") or "")
        gcs_uri = str(item.get("gcs_uri") or "")
        if not object_name or not gcs_uri:
            file_results.append(
                {
                    "object_name": object_name or "unknown",
                    "plotted": False,
                    "rows_inserted": 0,
                    "skipped_reason": "Missing object_name or gcs_uri",
                }
            )
            continue

        plot_type = classify_bt_plot_path(object_name, selection_object_names=selection_names)
        if plot_type is None:
            plot_type = classify_bt_plot_path(object_name)
        if plot_type is None:
            file_results.append(
                {
                    "object_name": object_name,
                    "plotted": False,
                    "rows_inserted": 0,
                    "skipped_reason": "File not eligible for DB plotting",
                    "plot_type": None,
                }
            )
            continue
        pending.append((item, object_name, gcs_uri, plot_type))

    async def _load(
        item: dict[str, Any], object_name: str, gcs_uri: str, plot_type: str
    ) -> tuple[dict[str, Any], str, str, bytes | None, str | None]:
        if item.get("content_b64"):
            file_bytes, byte_err = await asyncio.to_thread(
                _resolve_file_bytes,
                gcs_uri=gcs_uri,
                object_name=object_name,
                content_b64=item.get("content_b64"),
            )
        else:
            async with gcs_sem:
                file_bytes, byte_err = await asyncio.to_thread(
                    _resolve_file_bytes,
                    gcs_uri=gcs_uri,
                    object_name=object_name,
                    content_b64=None,
                )
        return item, object_name, plot_type, file_bytes, byte_err

    loaded = await asyncio.gather(*(_load(*row) for row in pending)) if pending else []

    csv_tasks: list[tuple[bytes, str]] = []
    for item, object_name, plot_type, file_bytes, byte_err in loaded:
        if file_bytes is None:
            file_results.append(
                {
                    "object_name": object_name,
                    "plotted": False,
                    "rows_inserted": 0,
                    "skipped_reason": byte_err or "Could not read file bytes",
                    "plot_type": plot_type,
                }
            )
            continue

        filename = Path(object_name).name
        if plot_type == "excel":
            try:
                result = await asyncio.to_thread(
                    plot_locations_list,
                    file_bytes,
                    filename,
                    destination_prefix,
                    plot_project_code=plot_project_code or item.get("plot_project_code"),
                    created_by=created_by,
                )
                file_results.append({"object_name": object_name, "plot_type": plot_type, **result})
            except Exception as exc:
                logger.exception("bt_plot excel failed for %s", object_name)
                file_results.append(
                    {
                        "object_name": object_name,
                        "plot_type": plot_type,
                        "plotted": False,
                        "rows_inserted": 0,
                        "skipped_reason": str(exc),
                    }
                )
            continue

        if plot_type == "kmz":
            try:
                result = await asyncio.to_thread(
                    plot_kmz_locations,
                    file_bytes,
                    filename,
                    destination_prefix,
                    plot_project_code=plot_project_code or item.get("plot_project_code"),
                    created_by=created_by,
                )
                file_results.append({"object_name": object_name, "plot_type": plot_type, **result})
            except Exception as exc:
                logger.exception("bt_plot kmz failed for %s", object_name)
                file_results.append(
                    {
                        "object_name": object_name,
                        "plot_type": plot_type,
                        "plotted": False,
                        "rows_inserted": 0,
                        "skipped_reason": str(exc),
                    }
                )
            continue

        csv_tasks.append((file_bytes, object_name))

    copy_batch: list[dict[str, Any]] = []
    csv_indexes: list[int] = []

    if csv_tasks:
        persisted = await asyncio.to_thread(
            _persist_csv_files_batch,
            csv_tasks,
            destination_prefix=destination_prefix,
            created_by=created_by,
            batch_ctx=batch_ctx,
        )
        for result, batch in persisted:
            csv_indexes.append(len(file_results))
            file_results.append(result)
            if result.get("plotted") and batch:
                copy_batch.extend(batch)

    if copy_batch:
        try:
            await asyncio.to_thread(publish_bt_csv_batch, pubsub, copy_batch)
        except Exception as exc:
            logger.exception("bt_plot csv batch copy failed")
            for index in csv_indexes:
                row = file_results[index]
                if row.get("plotted"):
                    row["plotted"] = False
                    row["rows_inserted"] = 0
                    row["skipped_reason"] = str(exc)

    plotted = sum(1 for r in file_results if r.get("plotted"))
    failed = len(file_results) - plotted
    total_inserted = sum(int(r.get("rows_inserted") or 0) for r in file_results)
    duration_ms = int((time.perf_counter() - t0) * 1000)

    logger.info(
        "bt_plot_bulk_done files=%d plotted=%d failed=%d rows=%d duration_ms=%d ingestify=1",
        len(file_results),
        plotted,
        failed,
        total_inserted,
        duration_ms,
    )
    if run_loc_backfill:
        await asyncio.to_thread(
            run_bt_loc_id_backfill_silent,
            plot_project_code=plot_project_code,
            destination_prefix=destination_prefix,
        )
    return {
        "total_files": len(file_results),
        "plotted": plotted,
        "failed": failed,
        "total_inserted": total_inserted,
        "files": file_results,
        "duration_ms": duration_ms,
        "fast_path": True,
    }


def execute_bt_plot_bulk(
    *,
    items: list[dict[str, Any]],
    destination_prefix: str = "",
    plot_project_code: str | None = None,
    created_by: str | None = None,
    run_loc_backfill: bool = True,
) -> dict[str, Any]:
    return asyncio.run(
        execute_bt_plot_bulk_async(
            items=items,
            destination_prefix=destination_prefix,
            plot_project_code=plot_project_code,
            created_by=created_by,
            run_loc_backfill=run_loc_backfill,
        )
    )
