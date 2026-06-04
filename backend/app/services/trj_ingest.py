from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any, Callable

from google.api_core.exceptions import NotFound
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.generator import DimJobTrans
from app.services import job_trans_store
from app.services.gcs_client import get_gcs_client
from app.services.raw_ingest import ingest_trj_bytes, ingest_trj_file

logger = logging.getLogger(__name__)


"""
Description: Normalizes a GCS prefix/path so it uses forward slashes and has no leading/trailing slashes.
Input: prefix: The raw source prefix/path. Can be None.
Output: A cleaned prefix string.
"""
def _normalize_prefix(prefix: str | None) -> str:
    return str(prefix or "").strip().replace("\\", "/").strip("/")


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


def no_trj_files_message(*, project_id: str, location_id: str, source_prefix: str) -> str:
    return (
        "No existing TRJ files found in GCS for "
        f"Project ID {project_id} and Location / Custom ID {location_id}. "
        f"Expected path: {source_prefix}"
    )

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
    if prefix:
        prefix = f"{prefix}/"
    client = get_gcs_client()

    try:
        blobs = [
            blob
            for blob in client.list_blobs(bucket_name, prefix=prefix)
            if str(blob.name).lower().endswith(".trj")
        ]
    except NotFound:
        blobs = []

    blobs.sort(key=lambda blob: blob.name)
    return blobs

"""
    Description:
        Main TRJ ingestion function.

        This function:
        1. Validates project_id and location_id.
        2. Builds or normalizes the GCS source prefix.
        3. Finds TRJ files from GCS.
        4. Processes all detected TRJ files, even if the same file was already ingested before.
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
    source_prefixes: list[str] | None = None,
    progress_callback: Callable[[dict[str, Any]], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
    created_by: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    commit_every_files = max(0, int(getattr(settings, "trj_commit_every_files", 25)))

    project_id = str(project_id or "").strip()
    location_id = str(location_id or "").strip()

    if not project_id:
        raise ValueError("Project ID is required.")

    if not location_id:
        raise ValueError("Location / Custom ID is required.")

    source_prefix_values = [
        _normalize_prefix(p)
        for p in (source_prefixes or ([source_prefix] if source_prefix else []))
        if _normalize_prefix(p)
    ]
    if not source_prefix_values:
        source_prefix_values = [
            _normalize_prefix(
                build_trj_source_prefix(
                    project_id=project_id,
                    location_id=location_id,
                )
            )
        ]
    source_prefix_values = list(dict.fromkeys(source_prefix_values))
    final_source_prefix = source_prefix_values[0] if len(source_prefix_values) == 1 else ";".join(source_prefix_values)

    blobs_by_name: dict[str, Any] = {}
    for prefix in source_prefix_values:
        for blob in find_trj_blobs(source_prefix=prefix):
            blobs_by_name[str(blob.name)] = blob
    blobs = sorted(blobs_by_name.values(), key=lambda blob: str(blob.name))

    if not blobs:
        raise FileNotFoundError(
            no_trj_files_message(
                project_id=project_id,
                location_id=location_id,
                source_prefix=final_source_prefix,
            )
        )

    project = job_trans_store.ensure_project(db, project_id)

    # Always process all detected TRJ files.
    # This allows the same file/project/location to be ingested again
    # and creates another set of tbl_job_trans rows.
    blobs_to_process = blobs

    skipped_objects: list[str] = []
    total_files = len(blobs_to_process)

    trj_ingest_job = DimJobTrans(
        trans_type="trj_ingest_run",
        proj_id=project.proj_id if project else None,
        source="trj_upload_app",
        created_by=created_by,
    )

    trj_ingest_job.status = "processing"
    trj_ingest_job.source_bucket = bucket_name
    trj_ingest_job.source_prefix = final_source_prefix
    trj_ingest_job.deliverable_type = "trj_ingest"
    trj_ingest_job.template_name = "database_only"
    trj_ingest_job.extra_params = {
        "project_id": project_id,
        "location_id": location_id,
        "source_prefixes": source_prefix_values,
        "duplicate_check_basis": "disabled",
    }

    db.add(trj_ingest_job)
    db.flush()

    total_rows = 0
    ingested_files = 0
    ingested_objects: list[str] = []

    def _update_run_progress(status: str = "processing") -> None:
        processed_files = ingested_files + len(skipped_objects)
        trj_ingest_job.status = status
        trj_ingest_job.row_count = total_rows
        trj_ingest_job.extra_params = {
            **(trj_ingest_job.extra_params or {}),
            "trj_file_count": ingested_files,
            "trajectory_count": total_rows,
            "skipped_file_count": len(skipped_objects),
            "skipped_objects": skipped_objects,
            "processed_file_count": processed_files,
            "total_detected_trj_file_count": len(blobs),
            "commit_every_files": commit_every_files,
        }

    try:
        if progress_callback:
            progress_callback(
                {
                    "stage": "processing",
                    "processed_files": 0,
                    "total_files": total_files,
                    "trajectory_count": 0,
                    "percent": 0,
                }
            )

        for index, blob in enumerate(blobs_to_process, start=1):
            if cancel_check and cancel_check():
                raise InterruptedError("TRJ ingest canceled by user.")
            object_name = str(blob.name)
            file_name = Path(object_name).name
            source = {
                "file_name": file_name,
                "object_name": object_name,
                "object_etag": getattr(blob, "etag", None),
                "file_size_bytes": getattr(blob, "size", None),
            }

            logger.info("Downloading TRJ from GCS: %s", object_name)
            try:
                with db.begin_nested():
                    content = blob.download_as_bytes()
                    if cancel_check and cancel_check():
                        raise InterruptedError("TRJ ingest canceled by user.")
                    dim_file = ingest_trj_bytes(
                        db,
                        run=trj_ingest_job,
                        source=source,
                        content=content,
                    )
            except AttributeError:
                try:
                    with db.begin_nested():
                        with tempfile.TemporaryDirectory() as tmpdir:
                            local_path = Path(tmpdir) / file_name
                            blob.download_to_filename(str(local_path))
                            dim_file = ingest_trj_file(
                                db,
                                run=trj_ingest_job,
                                source=source,
                                local_path=local_path,
                            )
                except Exception as exc:
                    skipped_objects.append(f"{object_name}: {exc}")
                    logger.warning("Skipping invalid TRJ file %s: %s", object_name, exc)
                    dim_file = None
            except InterruptedError:
                raise
            except Exception as exc:
                skipped_objects.append(f"{object_name}: {exc}")
                logger.warning("Skipping invalid TRJ file %s: %s", object_name, exc)
                dim_file = None

            if dim_file is None:
                if commit_every_files and (ingested_files + len(skipped_objects)) % commit_every_files == 0:
                    _update_run_progress()
                    db.commit()
                    logger.info(
                        "TRJ ingest committed batch: processed=%s/%s ingested=%s skipped=%s rows=%s prefix=%s",
                        ingested_files + len(skipped_objects),
                        total_files,
                        ingested_files,
                        len(skipped_objects),
                        total_rows,
                        final_source_prefix,
                    )
                if progress_callback:
                    progress_callback(
                        {
                            "stage": "processing",
                            "processed_files": ingested_files + len(skipped_objects),
                            "total_files": total_files,
                            "current_file": file_name,
                            "trajectory_count": total_rows,
                            "skipped_file_count": len(skipped_objects),
                            "percent": round((index / total_files) * 100, 2) if total_files else 100,
                        }
                    )
                continue

            trajectory_count = 0
            if getattr(dim_file, "payload", None):
                trajectory_count = int(
                    dim_file.payload.get("trajectory_count") or 0
                )

            total_rows += trajectory_count
            ingested_files += 1
            ingested_objects.append(object_name)
            if commit_every_files and (ingested_files + len(skipped_objects)) % commit_every_files == 0:
                _update_run_progress()
                db.commit()
                logger.info(
                    "TRJ ingest committed batch: processed=%s/%s ingested=%s skipped=%s rows=%s prefix=%s",
                    ingested_files + len(skipped_objects),
                    total_files,
                    ingested_files,
                    len(skipped_objects),
                    total_rows,
                    final_source_prefix,
                )
            if progress_callback:
                progress_callback(
                    {
                        "stage": "processing",
                        "processed_files": ingested_files + len(skipped_objects),
                        "total_files": total_files,
                        "current_file": file_name,
                        "trajectory_count": total_rows,
                        "skipped_file_count": len(skipped_objects),
                        "percent": round((index / total_files) * 100, 2) if total_files else 100,
                    }
                )

        _update_run_progress("completed")

        db.flush()
        if progress_callback:
            progress_callback(
                {
                    "stage": "completed",
                    "processed_files": ingested_files,
                    "total_files": total_files,
                    "trajectory_count": total_rows,
                    "percent": 100,
                }
            )

        if ingested_files == 0:
            message = "No TRJ files were ingested."
        elif skipped_objects:
            message = (
                f"TRJ ingest completed with {len(skipped_objects)} skipped file"
                f"{'s' if len(skipped_objects) != 1 else ''}. Good files were saved to the database."
            )
        else:
            message = "TRJ files uploaded to database successfully."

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
        # Batches may already be committed. Roll back the current partial batch,
        # then best-effort mark the run failed so it does not stay "processing".
        try:
            db.rollback()
            _update_run_progress("failed")
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("TRJ failed status update failed")
        logger.exception(
            "TRJ ingest failed after %s/%s files and %s rows for prefix %s",
            ingested_files,
            len(blobs),
            total_rows,
            final_source_prefix,
        )
        raise
