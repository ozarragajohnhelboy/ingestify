"""Process one Pub/Sub push message payload (GCS OBJECT_FINALIZE data bytes)."""
from __future__ import annotations

import logging

from app.gcs_events.json_export.handler import (
    JSON_EXPORT_CREATED_BY,
    ingest_inline_json_export_from_pubsub_bytes,
    ingest_json_export_from_gcs_event,
    try_build_json_event_from_notification_bytes,
)
from app.gcs_events.trj_handler import ingest_trj_from_gcs_event, try_build_trj_event_from_notification_bytes
from app.trj.ingestify.runtime import IngestifyRuntime

logger = logging.getLogger(__name__)


async def process_gcs_notification_bytes(
    data: bytes,
    *,
    runtime: IngestifyRuntime,
    trj_created_by: str,
    json_created_by: str = JSON_EXPORT_CREATED_BY,
) -> tuple[bool, str]:
    """
    Returns (ok, detail). ok=True means HTTP 200 (ack). ok=False means retry (HTTP 5xx).
    """
    logger.info("Processing Pub/Sub message.data payload (%s bytes)", len(data))

    inline_result = await ingest_inline_json_export_from_pubsub_bytes(
        data,
        runtime=runtime,
        created_by=json_created_by,
    )
    if inline_result is not None:
        if inline_result.ingested:
            return True, f"json_inline_ingested:{inline_result.trans_id}"
        if inline_result.skipped:
            logger.info(
                "Skipped inline JSON %s: %s",
                inline_result.object_name,
                inline_result.skipped_reason,
            )
            return True, f"json_inline_skipped:{inline_result.skipped_reason}"
        logger.error(
            "Failed inline JSON %s: %s",
            inline_result.object_name,
            inline_result.skipped_reason,
        )
        return False, inline_result.skipped_reason or "json_inline_ingest_failed"

    json_event = try_build_json_event_from_notification_bytes(data)
    if json_event is not None:
        result = await ingest_json_export_from_gcs_event(
            json_event,
            runtime=runtime,
            created_by=json_created_by,
        )
        if result.ingested:
            return True, f"json_ingested:{result.trans_id}"
        if result.skipped:
            logger.info("Skipped JSON %s: %s", json_event.object_name, result.skipped_reason)
            return True, f"json_skipped:{result.skipped_reason}"
        logger.error("Failed JSON %s: %s", json_event.object_name, result.skipped_reason)
        return False, result.skipped_reason or "json_ingest_failed"

    trj_event = try_build_trj_event_from_notification_bytes(data)
    if trj_event is not None:
        result = await ingest_trj_from_gcs_event(trj_event, runtime=runtime, created_by=trj_created_by)
        if result.ingested:
            return True, f"trj_ingested:{result.trans_id}"
        if result.skipped:
            logger.info("Skipped TRJ %s: %s", trj_event.object_name, result.skipped_reason)
            return True, f"trj_skipped:{result.skipped_reason}"
        logger.error("Failed TRJ %s: %s", trj_event.object_name, result.skipped_reason)
        return False, result.skipped_reason or "trj_ingest_failed"

    return True, "ignored_non_ingest_object"
