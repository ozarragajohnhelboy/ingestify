"""Compare planned BT uploads against GCS + optional orphan cleanup."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.services.upload_paths import blob_name_for_upload, unsafe_relative_path

logger = logging.getLogger(__name__)

_MANAGED_PREFIXES = ("Manual-counts/", "Supporting-files/")


def is_managed_upload_path(object_name: str) -> bool:
    """Only paths the BT uploader creates are included in sync/diff."""
    norm = object_name.replace("\\", "/").lstrip("/")
    return norm.startswith(_MANAGED_PREFIXES)


def normalize_object_name(object_name: str) -> str:
    return object_name.replace("\\", "/").lstrip("/")


def normalize_prefix(prefix: str) -> str:
    return prefix.strip().replace("\\", "/").strip("/")


def list_managed_objects(bucket_name: str, destination_prefix: str) -> dict[str, int]:
    """Return relative object_name -> size_bytes for all managed blobs under prefix."""
    from app.services.gcs_client import get_gcs_client

    prefix = normalize_prefix(destination_prefix)
    if not prefix:
        return {}

    blob_prefix = f"{prefix}/"
    client = get_gcs_client()
    out: dict[str, int] = {}
    for blob in client.list_blobs(bucket_name, prefix=blob_prefix):
        name = str(blob.name)
        if name.endswith("/"):
            continue
        rel = name[len(blob_prefix) :] if name.startswith(blob_prefix) else name
        if not rel or unsafe_relative_path(rel):
            continue
        if is_managed_upload_path(rel):
            out[normalize_object_name(rel)] = int(blob.size or 0)
    return out


def compute_upload_diff(
    *,
    destination_prefix: str,
    planned_paths: list[str],
) -> dict[str, Any]:
    """Classify planned uploads vs objects already in GCS under destination_prefix."""
    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    prefix = normalize_prefix(destination_prefix)

    planned = sorted(
        {
            normalize_object_name(p)
            for p in planned_paths
            if p and not unsafe_relative_path(p) and is_managed_upload_path(p)
        }
    )
    existing = list_managed_objects(bucket, prefix) if prefix else {}

    planned_set = set(planned)
    existing_set = set(existing)

    new_files = sorted(planned_set - existing_set)
    overwrite_names = sorted(planned_set & existing_set)
    removed_names = sorted(existing_set - planned_set)

    def _entry(name: str, size: int = 0) -> dict[str, Any]:
        return {
            "object_name": name,
            "blob_name": blob_name_for_upload(prefix, name),
            "size_bytes": size,
        }

    return {
        "bucket": bucket,
        "prefix": prefix,
        "new_files": new_files,
        "overwrites": [_entry(n, existing.get(n, 0)) for n in overwrite_names],
        "removed": [_entry(n, existing.get(n, 0)) for n in removed_names],
    }


def _find_csv_trans_id(conn: Any, *, project_code: str, file_name: str) -> str | None:
    row = conn.execute(
        text("""
            SELECT d.trans_id::text
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE p.project_code = :code
              AND d.file_name = :fn
              AND d.source = 'csv'
              AND d.trans_type = 'source_file'
            ORDER BY d.created_at DESC
            LIMIT 1
        """),
        {"code": project_code, "fn": file_name},
    ).fetchone()
    return row[0] if row else None


def _delete_csv_plot(conn: Any, *, project_code: str, file_name: str) -> bool:
    trans_id = _find_csv_trans_id(conn, project_code=project_code, file_name=file_name)
    if not trans_id:
        return False
    conn.execute(
        text("DELETE FROM dim_job_trans WHERE trans_id = CAST(:tid AS uuid)"),
        {"tid": trans_id},
    )
    return True


def remove_orphan_objects(
    *,
    destination_prefix: str,
    object_names: list[str],
    project_code: str | None = None,
) -> dict[str, Any]:
    """Delete GCS blobs and plotted CSV rows for paths no longer in the user's selection."""
    from app.services.gcs_client import delete_blob

    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    prefix = normalize_prefix(destination_prefix)
    code = (project_code or "").strip()

    deleted_gcs: list[str] = []
    deleted_db: list[str] = []
    skipped: list[str] = []
    errors: list[str] = []

    engine = get_engine()
    unique_names = sorted(
        {
            normalize_object_name(n)
            for n in object_names
            if n and not unsafe_relative_path(n) and is_managed_upload_path(n)
        }
    )

    for object_name in unique_names:
        blob_name = blob_name_for_upload(prefix, object_name)
        try:
            delete_blob(bucket, blob_name)
            deleted_gcs.append(object_name)
        except Exception as exc:
            errors.append(f"{object_name}: GCS delete failed — {exc}")
            continue

        if not code or not object_name.lower().endswith(".csv"):
            continue

        file_name = Path(object_name).name
        if engine is None:
            skipped.append(f"{object_name}: DB not configured")
            continue

        try:
            with engine.begin() as conn:
                if _delete_csv_plot(conn, project_code=code, file_name=file_name):
                    deleted_db.append(object_name)
        except Exception as exc:
            errors.append(f"{object_name}: DB delete failed — {exc}")

    return {
        "deleted_gcs": deleted_gcs,
        "deleted_db": deleted_db,
        "skipped_db": skipped,
        "errors": errors,
    }
