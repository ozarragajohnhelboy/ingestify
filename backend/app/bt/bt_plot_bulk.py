"""Bulk BT upload plotting (MetroCount-style batch + PostgreSQL COPY)."""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.db import get_engine
from app.bt.bt_paths import classify_bt_plot_path
from app.bt.bt_upload_validate import decode_validation_b64
from app.bt.bt_persist import (
    plot_csv_file_mappings,
    plot_locations_list,
    run_bt_loc_id_backfill_silent,
)
from app.services import job_trans_store
from app.services.gcs_client import download_blob_bytes
from app.bt.bt_plot_jobs import classify_for_plot

settings = get_settings()
logger = logging.getLogger(__name__)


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


def execute_bt_plot_bulk(
    *,
    items: list[dict[str, Any]],
    destination_prefix: str = "",
    plot_project_code: str | None = None,
    created_by: str | None = None,
) -> dict[str, Any]:
    """
    Plot many BT files in one pass.

    CSV interval rows: one transaction, merged PostgreSQL COPY (MetroCount pattern).
    Locations List Excel: plotted per file (dim_loc upsert).
    """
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

    selection_names = [str(item.get("object_name") or "") for item in items if item.get("object_name")]
    file_results: list[dict[str, Any]] = []
    csv_work: list[tuple[dict[str, Any], bytes, str]] = []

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
            plot_type = classify_for_plot(object_name)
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

        file_bytes, byte_err = _resolve_file_bytes(
            gcs_uri=gcs_uri,
            object_name=object_name,
            content_b64=item.get("content_b64"),
        )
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
                result = plot_locations_list(
                    file_bytes,
                    filename,
                    destination_prefix,
                    plot_project_code=plot_project_code or item.get("plot_project_code"),
                    created_by=created_by,
                )
                file_results.append({"object_name": object_name, "plot_type": plot_type, **result})
            except Exception as exc:
                logger.exception("bt_plot_bulk excel failed for %s", object_name)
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

        csv_work.append((item, file_bytes, object_name))

    csv_batches: list[dict[str, Any]] = []
    engine = get_engine()
    if csv_work:
        if engine is None:
            for _item, _bytes, object_name in csv_work:
                file_results.append(
                    {
                        "object_name": object_name,
                        "plot_type": "csv",
                        "plotted": False,
                        "rows_inserted": 0,
                        "skipped_reason": "DB not configured",
                    }
                )
        else:
            try:
                with engine.begin() as conn:
                    for item, file_bytes, object_name in csv_work:
                        filename = Path(object_name).name
                        outcome, batch = plot_csv_file_mappings(
                            conn,
                            file_bytes,
                            filename,
                            object_name,
                            destination_prefix,
                            created_by=created_by,
                        )
                        file_results.append(
                            {
                                "object_name": object_name,
                                "plot_type": "csv",
                                **{k: v for k, v in outcome.items() if k != "trans_id"},
                            }
                        )
                        if batch:
                            csv_batches.extend(batch)
                    if csv_batches:
                        job_trans_store.insert_bt_csv_transactions_batch(conn, csv_batches)
            except Exception as exc:
                logger.exception("bt_plot_bulk csv transaction failed")
                plotted_names = {r.get("object_name") for r in file_results if r.get("plotted")}
                for _item, _bytes, object_name in csv_work:
                    if object_name not in plotted_names and not any(
                        r.get("object_name") == object_name for r in file_results
                    ):
                        file_results.append(
                            {
                                "object_name": object_name,
                                "plot_type": "csv",
                                "plotted": False,
                                "rows_inserted": 0,
                                "skipped_reason": str(exc),
                            }
                        )
                    elif object_name in plotted_names:
                        for r in file_results:
                            if r.get("object_name") == object_name and r.get("plotted"):
                                r["plotted"] = False
                                r["skipped_reason"] = f"COPY insert failed: {exc}"

    plotted = sum(1 for r in file_results if r.get("plotted"))
    failed = len(file_results) - plotted
    total_inserted = sum(int(r.get("rows_inserted") or 0) for r in file_results)
    duration_ms = int((time.perf_counter() - t0) * 1000)

    logger.info(
        "bt_plot_bulk_done files=%d plotted=%d failed=%d rows=%d duration_ms=%d copy_rows=%d",
        len(file_results),
        plotted,
        failed,
        total_inserted,
        duration_ms,
        len(csv_batches),
    )
    run_bt_loc_id_backfill_silent(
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
