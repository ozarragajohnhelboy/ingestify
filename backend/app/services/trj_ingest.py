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


"""
Description: Normalizes a GCS prefix/path so it uses forward slashes and has no leading/trailing slashes.
Input: prefix: The raw source prefix/path. Can be None.
Output: A cleaned prefix string.
"""
def _normalize_prefix(prefix: str | None) -> str:
    return str(prefix or "").strip().replace("\\", "/").strip("/")


"""
Description: Normalizes a file path or file name for duplicate comparison.
Input: value: The raw file path or file name. Can be None.
Output: A lowercase, cleaned file key using forward slashes.
"""
def _normalize_file_key(value: str | None) -> str:
    return str(value or "").strip().replace("\\", "/").lower()

"""
Description: Builds possible duplicate-check keys for a TRJ file.
This allows duplicate checking to work whether the database stores:
    - the full file path
    - only the file name
Input: value: The raw file path or file name. Can be None.
Output: A set containing possible normalized file key variants.
"""
def _file_key_variants(value: str | None) -> set[str]:
    normalized = _normalize_file_key(value)

    if not normalized:
        return set()

    return {
        normalized,
        Path(normalized).name.lower(),
    }
"""
Description: Builds the GCS source prefix where TRJ files are expected to be stored.
    Example output: moved-from-storage/26-360050/001
Input:
    project_id: The project ID entered by the user.
    location_id: The location/custom ID entered by the user.
Output:
    The final GCS prefix used to search for TRJ files.
"""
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

"""
Description: Finds all TRJ files in the configured GCS bucket under the given source prefix.
Input: source_prefix: The GCS prefix/folder where TRJ files should be searched.
Output: A sorted list of GCS blob objects ending in .trj.
"""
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

"""
Description: Gets all TRJ file names/paths that were already ingested for the project.
This prevents the app from processing the same TRJ file again.

Input:
db: Active database session.
project: The project database record returned by ensure_project().

Output: A set of normalized file keys already found in dim_job_trans.file_name.
"""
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

"""
    Description:
        Main TRJ ingestion function.

        This function:
        1. Validates project_id and location_id.
        2. Builds or normalizes the GCS source prefix.
        3. Finds TRJ files from GCS.
        4. Checks dim_job_trans.file_name to skip already-ingested files.
        5. Creates a trj_ingest_run record in dim_job_trans.
        6. Downloads new TRJ files to a temporary folder.
        7. Calls ingest_trj_file() to store TRJ data in the database.
        8. Updates the run status, counts, and metadata.
        9. Returns the ingestion summary.

    Input:
        db: Active database session.
        project_id: The project ID entered by the user.
        location_id: The location/custom ID entered by the user.
        source_prefix: Optional custom GCS prefix. If not provided, the prefix is built automatically.

    Output:
        A dictionary containing the ingestion result, including:
        - success status
        - project_id
        - location_id
        - bucket
        - source_prefix
        - number of ingested TRJ files
        - trajectory count
        - skipped duplicate files
        - run ID
        - message
"""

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

    """
    Description: Checks whether a GCS TRJ blob was already ingested for this project.
        It compares the blob name against the existing file keys from dim_job_trans.file_name.
        This supports both full object paths and basename-only file names.

    Input:
        blob: The GCS blob object being checked.

    Output:
        True if the blob was already ingested.
        False if the blob is new and should still be processed.
    """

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