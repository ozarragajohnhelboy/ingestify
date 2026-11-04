"""TRJ GCS ingest orchestration — full ingestify_v2 backend concept."""
from __future__ import annotations

import asyncio
import logging
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_session_factory
from app import ingest_config
from app.models.db import DimJobTrans
from app.services import job_trans_store
from app.services.vehicle_type_lookup import VehicleTypeResolver
from app.trj.ingestify.dimension_context import prepare_trj_dimension_context
from app.trj.ingestify import rust_bridge
from app.trj.ingestify.runtime import IngestifyRuntime, build_trj_form_from_bytes_worker, get_ingestify_runtime
from app.trj.ingestify.trj_parser import inspect_trj_file_bytes
from app.trj.ingestify.trj_publish import publish_trj_upload_form
from app.trj.trj_folder_locations import loc_assignment_for_file, ordered_folder_location_ids
from app.trj.trj_jobs import (
    _normalize_prefix,
    build_trj_source_prefix,
    find_trj_blobs,
    no_trj_files_message,
)


def _resolve_trj_engine(engine: str | None) -> str | None:
    """Default local/GCS ingest to Rust when the sidecar is available."""
    if engine:
        return engine
    if ingest_config.TRJ_RUST_INGEST_ENABLED and rust_bridge.is_rust_ingest_enabled():
        return "rust"
    return None
from app.trj.trj_identity import validate_trj_identifier

logger = logging.getLogger(__name__)

_TRJ_DIM_LOCK_TIMEOUT_MS = 5000
_TRJ_DIM_STATEMENT_TIMEOUT_MS = 120000


def _blob_bytes(blob: Any) -> bytes:
    if hasattr(blob, "download_as_bytes"):
        return blob.download_as_bytes()
    raise AttributeError("GCS blob does not support download_as_bytes")


def _set_postgres_local_timeouts(
    session: Session,
    *,
    lock_timeout_ms: int = _TRJ_DIM_LOCK_TIMEOUT_MS,
    statement_timeout_ms: int = _TRJ_DIM_STATEMENT_TIMEOUT_MS,
) -> None:
    bind = session.get_bind()
    if getattr(getattr(bind, "dialect", None), "name", "") != "postgresql":
        return
    lock_timeout_ms = max(1, int(lock_timeout_ms))
    statement_timeout_ms = max(lock_timeout_ms, int(statement_timeout_ms))
    session.execute(text(f"SET LOCAL lock_timeout = '{lock_timeout_ms}ms'"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    session.execute(text(f"SET LOCAL statement_timeout = '{statement_timeout_ms}ms'"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.


def _create_trj_ingest_run(
    session_factory: Any,
    *,
    project_id: str,
    location_id: str,
    location_ids: list[str] | None = None,
    source_prefix: str,
    total_files: int,
    created_by: str | None,
) -> uuid.UUID:
    """Create the parent ``trj_ingest_run`` lineage row for this upload.

    Every per-file ``source_file`` row is parented to this run so DB validation,
    export, and analytics — all of which key on ``parent_trans_id`` /
    ``trans_type='trj_ingest_run'`` — can find the files this run ingested.
    """
    run_id = uuid.uuid4()
    session = session_factory()
    try:
        _set_postgres_local_timeouts(session)
        project = job_trans_store.ensure_project(
            session,
            project_id,
            created_by=created_by,
            parse_project_ref=False,
        )
        run = DimJobTrans(
            trans_id=run_id,
            parent_trans_id=None,
            trans_type="trj_ingest_run",
            proj_id=project.proj_id if project else None,
            source="trj_upload_app",
            parse_date=datetime.now(timezone.utc),
            created_by=created_by,
        )
        run.status = "processing"
        run.source_prefix = source_prefix
        run.extra_params = {"project_id": project_id, "location_id": location_id}
        if location_ids:
            run.extra_params["location_ids"] = list(location_ids)
        run._payload_set("total_detected_trj_file_count", total_files)
        if project:
            run._payload_set("project_code", project.project_code)
            run._payload_set("project_name", project.project_code)
        session.add(run)
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
    return run_id


def _prepare_trj_base_dimension_context(
    session_factory: Any,
    *,
    project_id: str,
    location_id: str,
    location_ids: list[str] | None = None,
    created_by: str | None,
) -> dict[str, Any]:
    """Ensure run-level TRJ dimensions once, before per-file workers fan out."""
    session = session_factory()
    try:
        _set_postgres_local_timeouts(session)
        project = job_trans_store.ensure_project(
            session,
            project_id,
            created_by=created_by,
            parse_project_ref=False,
        )
        resolved_location_ids = location_ids or [location_id]
        loc_ids_by_zone = {
            zone_index: job_trans_store.ensure_trj_loc_id(
                session,
                project_ref=project.proj_id if project else project_id,
                location_index=location_code,
            )
            for zone_index, location_code in enumerate(resolved_location_ids)
        }
        loc_id = loc_ids_by_zone.get(0)
        # Built once per run (loads + schema-ensures dim_vehicle_type a single
        # time) and reused for every file's vehicle-type-token resolution.
        vehicle_type_resolver = VehicleTypeResolver(session)
        session.commit()
        return {
            "project_code": project_id,
            "location_id": location_id,
            "proj_id": project.proj_id if project else None,
            "loc_id": loc_id,
            "loc_ids_by_zone": loc_ids_by_zone,
            "location_ids": list(resolved_location_ids),
            "vehicle_type_resolver": vehicle_type_resolver,
        }
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def _finalize_trj_ingest_run(
    session_factory: Any,
    *,
    run_id: uuid.UUID,
    status: str,
    trj_file_count: int,
    trajectory_count: int,
    skipped_file_count: int,
) -> None:
    """Mark the run row completed with final counts so validation can pick it up."""
    session = session_factory()
    try:
        run = session.get(DimJobTrans, run_id)
        if run is not None:
            run.status = status
            run._payload_set("trj_file_count", trj_file_count)
            run._payload_set("trajectory_count", trajectory_count)
            run._payload_set("skipped_file_count", skipped_file_count)
            run._payload_set("finished_at", datetime.now(timezone.utc).isoformat())
            session.commit()
    except Exception:
        session.rollback()
        logger.exception("Failed to finalize trj_ingest_run %s", run_id)
    finally:
        session.close()


async def _ingest_trj_work_items_async(
    *,
    project_id: str,
    location_id: str,
    resolved_location_ids: list[str],
    work_items: list[tuple[str, bytes | None, Any | None]],
    final_source_prefix: str,
    bucket_name: str,
    created_by: str | None,
    runtime: IngestifyRuntime,
    progress_callback: Callable[[dict[str, Any]], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
    engine: str | None = None,
    pre_skipped_objects: list[str] | None = None,
) -> dict[str, Any]:
    """Shared concurrent ingest pipeline for GCS blobs and local file bytes.

    Each work item is ``(object_name, file_bytes|None, blob|None)``. When
    ``file_bytes`` is missing the blob is downloaded, matching the cloud path.
    """
    created_by = created_by or "trj_gcs_api"
    engine = _resolve_trj_engine(engine)
    ingest_concurrency = max(1, int(ingest_config.INGEST_CONCURRENCY))
    loop = asyncio.get_running_loop()
    ingest_started_at = time.perf_counter()
    total_files = len(work_items)

    session_factory = get_session_factory()
    run_trans_uuid = _create_trj_ingest_run(
        session_factory,
        project_id=project_id,
        location_id=location_id,
        location_ids=resolved_location_ids,
        source_prefix=final_source_prefix,
        total_files=total_files,
        created_by=created_by,
    )
    base_dim_context = _prepare_trj_base_dimension_context(
        session_factory,
        project_id=project_id,
        location_id=location_id,
        location_ids=resolved_location_ids,
        created_by=created_by,
    )

    folder_original_ids = ordered_folder_location_ids([name for name, _, _ in work_items])
    ingested_objects: list[str] = []
    skipped_objects: list[str] = []
    pre_skipped = [item for item in (pre_skipped_objects or []) if item]
    total_rows = 0
    stage_totals_s = {"read": 0.0, "parse": 0.0, "db": 0.0}
    timed_file_count = 0
    sem = asyncio.Semaphore(ingest_concurrency)
    result_lock = asyncio.Lock()

    async def _parse_form(file_bytes: bytes, object_name: str) -> Any:
        return await loop.run_in_executor(
            runtime.parse_pool,
            build_trj_form_from_bytes_worker,
            object_name,
            file_bytes,
            created_by,
            False,
        )

    def _emit_progress(
        *,
        current_file: str | None = None,
        phase: str = "processing",
        percent: float | None = None,
    ) -> None:
        if not progress_callback:
            return
        processed = len(ingested_objects) + len(skipped_objects)
        if percent is None:
            percent = (processed / total_files) * 100 if total_files else 0
        percent = max(0.0, min(100.0, percent))
        progress_callback(
            {
                "stage": phase,
                "processed_files": processed,
                "total_files": total_files,
                "current_file": current_file,
                "trajectory_count": total_rows,
                "skipped_file_count": len(skipped_objects),
                "percent": round(percent, 2) if total_files else 0,
            }
        )

    async def _ingest_item(object_name: str, file_bytes: bytes | None, blob: Any | None) -> None:
        nonlocal total_rows, timed_file_count
        if cancel_check and cancel_check():
            raise InterruptedError("TRJ ingest canceled by user.")
        file_label = Path(object_name).name or object_name
        file_loc_id, file_loc_ids_by_zone = loc_assignment_for_file(
            object_name,
            folder_original_ids,
            base_dim_context.get("loc_ids_by_zone"),
        )
        async with sem:
            if cancel_check and cancel_check():
                raise InterruptedError("TRJ ingest canceled by user.")
            read_s = parse_s = db_s = 0.0
            try:
                # Rust engine: structured-CBOR TRJs from GCS or local bytes.
                # Returns None for anything else, which falls through to the
                # exact same Python path used when the engine is off.
                if engine == "rust" and rust_bridge.is_rust_ingest_enabled():
                    t0 = time.perf_counter()
                    rust_result = None
                    if blob is not None:
                        rust_result = await rust_bridge.ingest_file_via_rust(
                            bucket=bucket_name,
                            object_name=object_name,
                            filename=file_label,
                            trans_id=uuid.uuid4(),
                            parent_trans_id=run_trans_uuid,
                            created_by=created_by,
                            loc_id=file_loc_id,
                            loc_ids_by_zone=file_loc_ids_by_zone,
                            proj_id=base_dim_context.get("proj_id"),
                            project_code=base_dim_context.get("project_code"),
                        )
                    elif file_bytes is not None:
                        rust_result = await rust_bridge.ingest_bytes_via_rust(
                            file_bytes=file_bytes,
                            filename=file_label,
                            trans_id=uuid.uuid4(),
                            parent_trans_id=run_trans_uuid,
                            created_by=created_by,
                            loc_id=file_loc_id,
                            loc_ids_by_zone=file_loc_ids_by_zone,
                            proj_id=base_dim_context.get("proj_id"),
                            project_code=base_dim_context.get("project_code"),
                        )
                    rust_s = time.perf_counter() - t0
                    if rust_result is not None:
                        if cancel_check and cancel_check():
                            raise InterruptedError("TRJ ingest canceled by user.")
                        async with result_lock:
                            total_rows += int(rust_result.get("job_rows") or 0)
                            ingested_objects.append(object_name)
                            stage_totals_s["rust"] = stage_totals_s.get("rust", 0.0) + rust_s
                            timed_file_count += 1
                        _emit_progress(current_file=file_label, phase="processing")
                        return

                t0 = time.perf_counter()
                if file_bytes is None:
                    if blob is None:
                        raise ValueError(f"No bytes or blob for {object_name}")
                    file_bytes = await asyncio.to_thread(_blob_bytes, blob)
                read_s = time.perf_counter() - t0

                if cancel_check and cancel_check():
                    raise InterruptedError("TRJ ingest canceled by user.")

                t0 = time.perf_counter()
                upload_form = await _parse_form(file_bytes, object_name)
                parse_s = time.perf_counter() - t0

                if cancel_check and cancel_check():
                    raise InterruptedError("TRJ ingest canceled by user.")

                if not upload_form.validation_status:
                    async with result_lock:
                        skipped_objects.append(f"{object_name}: {'; '.join(upload_form.validation_errors)}")
                        stage_totals_s["read"] += read_s
                        stage_totals_s["parse"] += parse_s
                        timed_file_count += 1
                    _emit_progress(
                        current_file=file_label,
                        phase="processing",
                    )
                    return

                t0 = time.perf_counter()
                session = session_factory()
                try:
                    _set_postgres_local_timeouts(session)
                    dim_context = await asyncio.to_thread(
                        prepare_trj_dimension_context,
                        session,
                        form=upload_form,
                        created_by=created_by,
                        project_id=project_id,
                        location_id=location_id,
                        location_ids=resolved_location_ids,
                        base_context=base_dim_context,
                        vehicle_type_resolver=base_dim_context.get("vehicle_type_resolver"),
                    )
                    session.commit()
                except Exception:
                    session.rollback()
                    raise
                finally:
                    session.close()

                if cancel_check and cancel_check():
                    raise InterruptedError("TRJ ingest canceled by user.")

                trans_id = uuid.uuid4()
                # Run sync publish+ack off the event loop so disconnect/cancel can
                # interrupt this task instead of blocking for up to the ack timeout.
                write_result = await asyncio.to_thread(
                    publish_trj_upload_form,
                    form=upload_form,
                    pubsub=runtime.pubsub,
                    trans_id=trans_id,
                    parent_trans_id=run_trans_uuid,
                    created_by=created_by,
                    wait_for_ack=True,
                    loc_id=file_loc_id or dim_context["loc_id"],
                    loc_ids_by_zone=file_loc_ids_by_zone
                    or dim_context.get("loc_ids_by_zone")
                    or base_dim_context.get("loc_ids_by_zone"),
                    proj_id=dim_context["proj_id"],
                    project_code=dim_context["project_code"],
                    vehicle_type_ids=dim_context["vehicle_type_ids"],
                )
                db_s = time.perf_counter() - t0

                if cancel_check and cancel_check():
                    raise InterruptedError("TRJ ingest canceled by user.")

                async with result_lock:
                    total_rows += int(write_result.get("job_rows") or 0)
                    ingested_objects.append(object_name)
                    stage_totals_s["read"] += read_s
                    stage_totals_s["parse"] += parse_s
                    stage_totals_s["db"] += db_s
                    timed_file_count += 1
                _emit_progress(
                    current_file=file_label,
                    phase="processing",
                )
            except InterruptedError:
                raise
            except Exception as exc:
                logger.exception("Ingestify TRJ ingest failed for %s", object_name)
                async with result_lock:
                    skipped_objects.append(f"{object_name}: {exc}")
                    stage_totals_s["read"] += read_s
                    stage_totals_s["parse"] += parse_s
                    stage_totals_s["db"] += db_s
                    timed_file_count += 1
                _emit_progress(
                    current_file=file_label,
                    phase="processing",
                )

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

    tasks = [
        asyncio.create_task(_ingest_item(object_name, file_bytes, blob))
        for object_name, file_bytes, blob in work_items
    ]
    try:
        while tasks:
            if cancel_check and cancel_check():
                for task in tasks:
                    if not task.done():
                        task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                raise InterruptedError("TRJ ingest canceled by user.")

            done, pending = await asyncio.wait(
                tasks,
                timeout=0.2,
                return_when=asyncio.FIRST_COMPLETED,
            )
            tasks = list(pending)
            for task in done:
                exc = task.exception() if not task.cancelled() else None
                if isinstance(exc, InterruptedError):
                    for pending_task in tasks:
                        pending_task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    raise exc
                if exc is not None:
                    raise exc
    except (asyncio.CancelledError, InterruptedError):
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise

    # Each file waits for its header/parent/child COPY acknowledgements in
    # publish_trj_upload_form, so the completed run is ready for DB validation.

    if progress_callback:
        progress_callback(
            {
                "stage": "completed",
                "processed_files": total_files,
                "total_files": total_files,
                "trajectory_count": total_rows,
                "skipped_file_count": len(skipped_objects),
                "percent": 100,
            }
        )

    wall_ms = int((time.perf_counter() - ingest_started_at) * 1000)
    rust_work_s = stage_totals_s.get("rust", 0.0)
    total_work = sum(stage_totals_s.values())
    if total_work > 0:
        read_ms = int((stage_totals_s["read"] / total_work) * wall_ms)
        parse_ms = int((stage_totals_s["parse"] / total_work) * wall_ms)
        rust_ms = int((rust_work_s / total_work) * wall_ms)
        write_db_ms = max(0, wall_ms - read_ms - parse_ms - rust_ms)
    else:
        read_ms = parse_ms = rust_ms = write_db_ms = 0

    skipped_messages = [*pre_skipped, *skipped_objects]
    if len(ingested_objects) == 0:
        message = "No TRJ files were ingested."
    elif skipped_messages:
        message = (
            f"TRJ ingest completed with {len(skipped_messages)} skipped file"
            f"{'s' if len(skipped_messages) != 1 else ''}."
        )
    else:
        message = "TRJ files uploaded to database successfully."

    run_trans_id = str(run_trans_uuid)
    _finalize_trj_ingest_run(
        session_factory,
        run_id=run_trans_uuid,
        status="completed",
        trj_file_count=len(ingested_objects),
        trajectory_count=total_rows,
        skipped_file_count=len(skipped_messages),
    )
    return {
        "success": bool(ingested_objects),
        "project_id": project_id,
        "location_id": location_id,
        "location_ids": resolved_location_ids,
        "bucket": bucket_name,
        "source_prefix": final_source_prefix,
        "trj_file_count": len(ingested_objects),
        "trajectory_count": total_rows,
        "ingested_objects": ingested_objects,
        "skipped_file_count": len(skipped_messages),
        "skipped_objects": skipped_messages,
        "total_detected_trj_file_count": total_files + len(pre_skipped),
        "run_id": run_trans_id,
        "run_trans_id": run_trans_id,
        "timings": {
            "wall_ms": wall_ms,
            "read_ms": read_ms,
            "parse_ms": parse_ms,
            "write_db_ms": write_db_ms,
            "raw_read_work_ms": int(stage_totals_s["read"] * 1000),
            "raw_parse_work_ms": int(stage_totals_s["parse"] * 1000),
            "raw_write_db_work_ms": int(stage_totals_s["db"] * 1000),
            "rust_ms": rust_ms,
            "raw_rust_work_ms": int(rust_work_s * 1000),
            "processed_files": timed_file_count,
        },
        "message": message,
    }


async def ingest_trj_files_async(
    *,
    project_id: str,
    location_id: str,
    location_ids: list[str] | None = None,
    source_prefix: str | None = None,
    source_prefixes: list[str] | None = None,
    local_files: list[tuple[str, bytes]] | None = None,
    created_by: str | None = None,
    runtime: IngestifyRuntime | None = None,
    progress_callback: Callable[[dict[str, Any]], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
    engine: str | None = None,
    skip_object_names: list[str] | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    project_id = validate_trj_identifier(project_id, "Project ID")
    raw_location_ids = location_ids or [location_id]
    resolved_location_ids = [
        validate_trj_identifier(value, f"Location / Custom ID for Zone {index}")
        for index, value in enumerate(raw_location_ids)
    ]
    location_id = resolved_location_ids[0]
    runtime = runtime or get_ingestify_runtime()

    if local_files is not None:
        if progress_callback:
            progress_callback(
                {
                    "stage": "preparing",
                    "message": "Preparing local TRJ files...",
                    "processed_files": 0,
                    "total_files": 0,
                    "trajectory_count": 0,
                    "skipped_file_count": 0,
                    "percent": 0,
                }
            )
        work_items: list[tuple[str, bytes | None, Any | None]] = []
        pre_skipped_objects: list[str] = []
        for name, data in local_files:
            object_name = str(name or "").strip()
            if not object_name:
                continue
            skip_reason = inspect_trj_file_bytes(data or b"", filename=object_name)
            if skip_reason:
                pre_skipped_objects.append(f"{object_name}: {skip_reason}")
                continue
            work_items.append((object_name, data, None))
        if not work_items:
            raise FileNotFoundError("No valid TRJ files were provided for local ingest.")
        final_source_prefix = _normalize_prefix(source_prefix) or "local"
        return await _ingest_trj_work_items_async(
            project_id=project_id,
            location_id=location_id,
            resolved_location_ids=resolved_location_ids,
            work_items=work_items,
            final_source_prefix=final_source_prefix,
            bucket_name="",
            created_by=created_by or "trj_local_api",
            runtime=runtime,
            progress_callback=progress_callback,
            cancel_check=cancel_check,
            engine=engine,
            pre_skipped_objects=pre_skipped_objects,
        )

    source_prefix_values = [
        _normalize_prefix(p)
        for p in (source_prefixes or ([source_prefix] if source_prefix else []))
        if _normalize_prefix(p)
    ]
    if not source_prefix_values:
        source_prefix_values = [_normalize_prefix(build_trj_source_prefix(project_id=project_id, location_id=location_id))]
    source_prefix_values = list(dict.fromkeys(source_prefix_values))
    final_source_prefix = source_prefix_values[0] if len(source_prefix_values) == 1 else ";".join(source_prefix_values)

    if progress_callback:
        progress_callback(
            {
                "stage": "preparing",
                "message": "Listing TRJ files in GCS...",
                "processed_files": 0,
                "total_files": 0,
                "trajectory_count": 0,
                "skipped_file_count": 0,
                "percent": 0,
            }
        )

    blobs_by_name: dict[str, Any] = {}
    pre_skipped_objects: list[str] = []
    seen_skipped: set[str] = set()
    skip_names = {
        str(name or "").strip().replace("\\", "/")
        for name in (skip_object_names or [])
        if str(name or "").strip()
    }
    for prefix in source_prefix_values:
        for blob in find_trj_blobs(source_prefix=prefix):
            object_name = str(blob.name)
            normalized_name = object_name.replace("\\", "/")
            size = int(getattr(blob, "size", 0) or 0)
            skip_reason = None
            if size <= 0:
                skip_reason = "empty TRJ file"
            elif normalized_name in skip_names:
                skip_reason = "excluded as invalid TRJ file"
            if skip_reason:
                if object_name not in seen_skipped:
                    seen_skipped.add(object_name)
                    pre_skipped_objects.append(f"{object_name}: {skip_reason}")
                continue
            blobs_by_name[object_name] = blob
    blobs = sorted(blobs_by_name.values(), key=lambda b: str(b.name))
    if not blobs:
        raise FileNotFoundError(
            no_trj_files_message(project_id=project_id, location_id=location_id, source_prefix=final_source_prefix)
        )

    work_items = [(str(blob.name), None, blob) for blob in blobs]
    return await _ingest_trj_work_items_async(
        project_id=project_id,
        location_id=location_id,
        resolved_location_ids=resolved_location_ids,
        work_items=work_items,
        final_source_prefix=final_source_prefix,
        bucket_name=bucket_name,
        created_by=created_by or "trj_gcs_api",
        runtime=runtime,
        progress_callback=progress_callback,
        cancel_check=cancel_check,
        engine=engine,
        pre_skipped_objects=pre_skipped_objects,
    )


def ingest_trj_files_to_database(
    db: Session,
    *,
    project_id: str,
    location_id: str,
    location_ids: list[str] | None = None,
    source_prefix: str | None = None,
    source_prefixes: list[str] | None = None,
    created_by: str | None = None,
    progress_callback: Callable[[dict[str, Any]], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    _ = db
    return asyncio.run(
        ingest_trj_files_async(
            project_id=project_id,
            location_id=location_id,
            location_ids=location_ids,
            source_prefix=source_prefix,
            source_prefixes=source_prefixes,
            created_by=created_by,
            progress_callback=progress_callback,
            cancel_check=cancel_check,
        )
    )
