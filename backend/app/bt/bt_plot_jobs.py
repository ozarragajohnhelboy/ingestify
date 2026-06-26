from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.bt.bt_paths import classify_bt_plot_path
from app.bt.bt_persist import plot_csv_file, plot_locations_list, run_bt_loc_id_backfill_silent
from app.services.gcs_client import download_blob_bytes

settings = get_settings()
logger = logging.getLogger(__name__)


def classify_for_plot(object_name: str) -> str | None:
    return classify_bt_plot_path(object_name)


def execute_plot_job(
    *,
    gcs_uri: str,
    object_name: str,
    destination_prefix: str,
    plot_project_code: str | None = None,
    created_by: str | None = None,
    file_bytes: bytes | None = None,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    plot_type = classify_for_plot(object_name)

    if plot_type is None:
        return {
            "plotted": False,
            "table": None,
            "rows_inserted": 0,
            "skipped_reason": "File not eligible for DB plotting",
            "plot_type": None,
            "duration_ms": int((time.perf_counter() - t0) * 1000),
        }

    bucket_name = settings.gcs_bucket_name
    gcs_prefix = f"gs://{bucket_name}/"
    if not gcs_uri.startswith(gcs_prefix):
        return {
            "plotted": False,
            "table": None,
            "rows_inserted": 0,
            "skipped_reason": f"gcs_uri bucket mismatch (expected {gcs_prefix})",
            "plot_type": plot_type,
            "duration_ms": int((time.perf_counter() - t0) * 1000),
        }

    blob_name = gcs_uri[len(gcs_prefix) :]
    filename = Path(object_name).name

    try:
        if file_bytes is None:
            try:
                file_bytes = download_blob_bytes(bucket_name, blob_name, for_bt_upload=True)
            except Exception as exc:
                return {
                    "plotted": False,
                    "table": None,
                    "rows_inserted": 0,
                    "skipped_reason": f"GCS download failed: {exc}",
                    "plot_type": plot_type,
                    "duration_ms": int((time.perf_counter() - t0) * 1000),
                }

        if plot_type == "excel":
            result = plot_locations_list(
                file_bytes,
                filename,
                destination_prefix,
                plot_project_code=plot_project_code,
                created_by=created_by,
            )
        else:
            result = plot_csv_file(
                file_bytes,
                filename,
                object_name,
                destination_prefix,
                created_by=created_by,
            )

        run_bt_loc_id_backfill_silent(
            plot_project_code=plot_project_code,
            destination_prefix=destination_prefix,
        )

        return {
            **result,
            "plot_type": plot_type,
            "duration_ms": int((time.perf_counter() - t0) * 1000),
        }
    except Exception as exc:
        logger.exception("plot job failed for %s", object_name)
        return {
            "plotted": False,
            "table": None,
            "rows_inserted": 0,
            "skipped_reason": f"Plot failed: {exc}",
            "plot_type": plot_type,
            "duration_ms": int((time.perf_counter() - t0) * 1000),
        }
