"""Single-file TRJ ingest from a GCS Pub/Sub event (does not modify TRJ UI jobs)."""
from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from app.config import get_settings
from app.db import get_session_factory
from app.gcs_events.idempotency import is_already_ingested
from app.gcs_events.models import GcsTrjIngestEvent, IngestResult
from app.gcs_events.path_parser import parse_trj_path
from app.services.gcs_client import download_blob_bytes
from app.trj.ingestify.dimension_context import prepare_trj_dimension_context
from app.trj.ingestify.runtime import IngestifyRuntime, build_trj_form_from_bytes_worker
from app.trj.ingestify.trj_publish import publish_trj_upload_form

logger = logging.getLogger(__name__)


def try_build_trj_event_from_notification_bytes(
    data: bytes,
    *,
    moved_from_prefix: str | None = None,
) -> GcsTrjIngestEvent | None:
    """Decode Pub/Sub payload; return None when the object is not a plottable TRJ path."""
    from app.gcs_events.models import decode_gcs_notification_bytes, notification_to_trj_event

    settings = get_settings()
    prefix = moved_from_prefix if moved_from_prefix is not None else settings.gcs_moved_from_prefix
    try:
        notification = decode_gcs_notification_bytes(data)
    except ValueError as exc:
        logger.info("Not a TRJ GCS notification: %s", exc)
        return None
    parsed = parse_trj_path(notification.name, moved_from_prefix=prefix)
    if parsed is None:
        return None
    return notification_to_trj_event(
        notification,
        project_id=parsed.project_id,
        location_id=parsed.location_id,
    )


async def ingest_trj_from_gcs_event(
    event: GcsTrjIngestEvent,
    *,
    runtime: IngestifyRuntime,
    created_by: str | None = None,
) -> IngestResult:
    settings = get_settings()
    created_by = (created_by or settings.gcs_pubsub_created_by or "gcs_pubsub_ingest").strip()
    session_factory = get_session_factory()
    if session_factory is None:
        return IngestResult(
            object_name=event.object_name,
            ingested=False,
            skipped_reason="DATABASE_URL not configured",
        )

    loop = asyncio.get_running_loop()
    try:
        file_bytes = await asyncio.to_thread(
            download_blob_bytes,
            event.bucket,
            event.object_name,
            for_bt_upload=False,
        )
    except Exception as exc:
        logger.exception("GCS download failed for %s", event.object_name)
        return IngestResult(
            object_name=event.object_name,
            ingested=False,
            skipped_reason=f"GCS download failed: {exc}",
        )

    if not file_bytes:
        return IngestResult(
            object_name=event.object_name,
            ingested=False,
            skipped_reason="Empty TRJ file",
        )

    upload_form = await loop.run_in_executor(
        runtime.parse_pool,
        build_trj_form_from_bytes_worker,
        event.object_name,
        file_bytes,
        created_by,
        False,
    )

    if not upload_form.validation_status:
        reason = "; ".join(upload_form.validation_errors) or "TRJ validation failed"
        return IngestResult(
            object_name=event.object_name,
            ingested=False,
            skipped=True,
            skipped_reason=reason,
        )

    with session_factory() as session:
        if is_already_ingested(
            session,
            object_name=event.object_name,
            file_hash=upload_form.file_hash,
        ):
            return IngestResult(
                object_name=event.object_name,
                ingested=False,
                skipped=True,
                skipped_reason="Already ingested (same file_name and file_hash)",
            )

    session = session_factory()
    try:
        dim_context = await asyncio.to_thread(
            prepare_trj_dimension_context,
            session,
            form=upload_form,
            created_by=created_by,
            project_id=event.project_id,
            location_id=event.location_id,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()

    trans_id = uuid.uuid4()
    write_result: dict[str, Any] = publish_trj_upload_form(
        form=upload_form,
        pubsub=runtime.pubsub,
        trans_id=trans_id,
        parent_trans_id=None,
        created_by=created_by,
        wait_for_ack=True,
        loc_id=dim_context["loc_id"],
        proj_id=dim_context["proj_id"],
        project_code=dim_context["project_code"],
        vehicle_type_ids=dim_context["vehicle_type_ids"],
    )

    logger.info(
        "Pub/Sub TRJ ingest OK %s trans_id=%s job_rows=%s",
        event.object_name,
        write_result.get("trans_id"),
        write_result.get("job_rows"),
    )
    return IngestResult(
        object_name=event.object_name,
        ingested=True,
        trans_id=str(write_result.get("trans_id") or trans_id),
        job_rows=int(write_result.get("job_rows") or 0),
        object_rows=int(write_result.get("object_rows") or 0),
    )
