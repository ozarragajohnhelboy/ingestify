from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any

from sqlalchemy import select, func
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.generator import DimJobTrans
from app.services import job_trans_store
from app.services.gcs_client import get_gcs_client
from app.services.raw_ingest import ingest_trj_file

logger = logging.getLogger(__name__)


def _normalize_prefix(prefix: str | None) -> str:
    return str(prefix or "").strip().replace("\\", "/").strip("/")


def _normalize_file_key(value: str | None) -> str:
    return str(value or "").strip().replace("\\", "/").lower()


def _file_key_variants(value: str | None) -> set[str]:
    normalized = _normalize_file_key(value)

    if not normalized:
        return set()

    return {
        normalized,
        Path(normalized).name.lower(),
    }

def build_trj_source_prefix(
    *,
    project_id: str,
    location_id: str,
) -> str:
    settings = get_settings()

    base_prefix = str(settings.gcs_moved_from_prefix or "moved-from-storage/").strip()
    base_prefix = base_prefix.replace("\\", "/").strip("/")

    project_id = str(project_id or "").strip().strip("/")
    location_id = str(location_id or "").strip().strip("/")

    return f"{base_prefix}/{project_id}/{location_id}"


def find_trj_blobs(
    *,
    source_prefix: str,
) -> list[Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name

    prefix = _normalize_prefix(source_prefix)
    client = get_gcs_client()

    blobs = [
        blob
        for blob in client.list_blobs(bucket_name, prefix=prefix)
        if str(blob.name).lower().endswith(".trj")
    ]

    blobs.sort(key=lambda blob: blob.name)
    return blobs


def get_already_ingested_trj_file_keys(
    db: Session,
    *,
    project,
) -> set[str]:
    """
    Prevent duplicate TRJ ingestion using dim_job_trans.file_name.

    This supports both:
    - file_name stored as full path
    - file_name stored as basename only
    """
    if not project:
        return set()

    stmt = (
        select(DimJobTrans.file_name)
        .where(DimJobTrans.proj_id == project.proj_id)
        .where(DimJobTrans.file_name.is_not(None))
    )

    existing_keys: set[str] = set()

    for file_name in db.execute(stmt).scalars().all():
        existing_keys.update(_file_key_variants(file_name))

    return existing_keys


def ingest_trj_files_to_database(
    db: Session,
    *,
    project_id: str,
    location_id: str,
    source_prefix: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name

    project_id = str(project_id or "").strip()
    location_id = str(location_id or "").strip()

    if not project_id:
        raise ValueError("Project ID is required.")

    if not location_id:
        raise ValueError("Location / Custom ID is required.")

    final_source_prefix = _normalize_prefix(
        source_prefix
        or build_trj_source_prefix(
            project_id=project_id,
            location_id=location_id,
        )
    )

    blobs = find_trj_blobs(source_prefix=final_source_prefix)

    if not blobs:
        raise FileNotFoundError(f"No TRJ files found under: {final_source_prefix}")

    project = job_trans_store.ensure_project(db, project_id)

    already_ingested_file_keys = get_already_ingested_trj_file_keys(
        db,
        project=project,
    )


    def _blob_already_ingested(blob: Any) -> bool:
        blob_keys = _file_key_variants(str(blob.name))
        return bool(blob_keys & already_ingested_file_keys)


    blobs_to_process = [
        blob for blob in blobs
        if not _blob_already_ingested(blob)
    ]

    skipped_objects = [
        str(blob.name) for blob in blobs
        if _blob_already_ingested(blob)
    ]

    trj_ingest_job = DimJobTrans(
        trans_type="trj_ingest_run",
        proj_id=project.proj_id if project else None,
        source="trj_upload_app",
    )

    trj_ingest_job.status = "processing"
    trj_ingest_job.source_bucket = bucket_name
    trj_ingest_job.source_prefix = final_source_prefix
    trj_ingest_job.deliverable_type = "trj_ingest"
    trj_ingest_job.template_name = "database_only"
    trj_ingest_job.extra_params = {
        "location_id": location_id,
        "duplicate_check_basis": "dim_job_trans.file_name",
    }

    db.add(trj_ingest_job)
    db.flush()

    total_rows = 0
    ingested_files = 0
    ingested_objects: list[str] = []

    try:
        if blobs_to_process:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmpdir_path = Path(tmpdir)

                for blob in blobs_to_process:
                    object_name = str(blob.name)
                    file_name = Path(object_name).name
                    local_path = tmpdir_path / file_name

                    logger.info("Downloading TRJ from GCS: %s", object_name)
                    blob.download_to_filename(str(local_path))

                    dim_file = ingest_trj_file(
                        db,
                        run=trj_ingest_job,
                        source={
                            "file_name": file_name,
                            "object_name": object_name,
                            "object_etag": getattr(blob, "etag", None),
                            "file_size_bytes": getattr(blob, "size", None),
                        },
                        local_path=local_path,
                    )

                    trajectory_count = 0
                    if getattr(dim_file, "payload", None):
                        trajectory_count = int(
                            dim_file.payload.get("trajectory_count") or 0
                        )

                    total_rows += trajectory_count
                    ingested_files += 1
                    ingested_objects.append(object_name)

        trj_ingest_job.status = "completed"
        trj_ingest_job.row_count = total_rows
        trj_ingest_job.extra_params = {
            **(trj_ingest_job.extra_params or {}),
            "trj_file_count": ingested_files,
            "trajectory_count": total_rows,
            "skipped_file_count": len(skipped_objects),
            "total_detected_trj_file_count": len(blobs),
        }

        db.flush()

        if ingested_files == 0:
            message = "No new TRJ files ingested. All detected TRJ files were already processed."
        else:
            message = "TRJ files ingested to database successfully."

        return {
            "success": True,
            "project_id": project_id,
            "location_id": location_id,
            "bucket": bucket_name,
            "source_prefix": final_source_prefix,
            "trj_file_count": ingested_files,
            "trajectory_count": total_rows,
            "ingested_objects": ingested_objects,
            "skipped_file_count": len(skipped_objects),
            "skipped_objects": skipped_objects,
            "total_detected_trj_file_count": len(blobs),
            "run_id": str(trj_ingest_job.id),
            "run_trans_id": str(trj_ingest_job.trans_id),
            "message": message,
        }

    except Exception:
        trj_ingest_job.status = "failed"
        trj_ingest_job.extra_params = {
            **(trj_ingest_job.extra_params or {}),
            "trj_file_count": ingested_files,
            "trajectory_count": total_rows,
            "skipped_file_count": len(skipped_objects),
            "total_detected_trj_file_count": len(blobs),
        }
        db.flush()
        raise