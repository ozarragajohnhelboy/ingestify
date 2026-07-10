"""Ingest other-team JSON export documents into tbl_job_trans."""
from __future__ import annotations

import asyncio
import logging
import uuid

from app.config import get_settings
from app.db import get_session_factory
from app.gcs_events.json_export.chunk_session import (
    ChunkSessionState,
    create_chunk_session,
    is_chunk_already_received,
    load_chunk_session,
    mark_chunk_header_created,
    record_chunk_receipt,
)
from app.gcs_events.json_export.idempotency import (
    is_dim_job_trans_header_present,
    is_transaction_already_ingested,
)
from app.gcs_events.json_export.mapper import build_header_copy, build_job_and_object_copies
from app.gcs_events.json_export.models import (
    ExternalExportDocument,
    GcsJsonIngestEvent,
    JsonIngestResult,
    PUBSUB_MAX_MESSAGE_BYTES,
    inline_json_export_object_name,
    inline_json_export_object_name_from_payload,
    is_multi_chunk_export,
    parse_export_document_bytes,
    parse_export_document_dict,
    primary_location_id,
    resolve_message_chunk_index,
    resolve_total_chunks,
    try_parse_inline_json_export_payload,
)
from app.gcs_events.json_export.publish import (
    content_sha256,
    publish_json_export_batch,
    publish_json_export_rows,
)
from app.gcs_events.models import decode_gcs_notification_bytes
from app.services.gcs_client import download_blob_bytes
from app.services import job_trans_store
from app.trj.ingestify.runtime import IngestifyRuntime

logger = logging.getLogger(__name__)

JSON_EXPORT_CREATED_BY = "gcs_json_export_ingest"


def try_build_json_event_from_notification_bytes(data: bytes) -> GcsJsonIngestEvent | None:
    try:
        notification = decode_gcs_notification_bytes(data)
    except ValueError as exc:
        logger.info("Not a JSON GCS notification: %s", exc)
        return None
    object_name = notification.name.replace("\\", "/").strip()
    if not object_name.lower().endswith(".json"):
        return None
    bucket = notification.bucket.strip()
    return GcsJsonIngestEvent(
        bucket=bucket,
        object_name=object_name,
        gcs_uri=f"gs://{bucket}/{object_name}",
    )


def _resolve_created_by(created_by: str | None) -> str:
    return (created_by or JSON_EXPORT_CREATED_BY).strip()


def _resolve_trans_id_for_export(transaction_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(transaction_id).strip())
    except ValueError:
        return uuid.uuid4()


def _validate_chunk_document(document: ExternalExportDocument) -> str | None:
    total_chunks = resolve_total_chunks(document)
    if total_chunks is None or total_chunks < 2:
        return "Multi-chunk export requires total_chunks >= 2"
    chunk_index = resolve_message_chunk_index(document)
    if chunk_index < 0 or chunk_index >= total_chunks:
        return f"Invalid chunk_index={chunk_index} for total_chunks={total_chunks}"
    if not document.trajectories:
        return "Chunk message requires at least one trajectory"
    for trajectory in document.trajectories:
        if int(trajectory.chunk_index) != chunk_index:
            return (
                f"Trajectory chunk_index={trajectory.chunk_index} "
                f"does not match message chunk_index={chunk_index}"
            )
    return None


async def ingest_json_export_chunk_document(
    document: ExternalExportDocument,
    *,
    runtime: IngestifyRuntime,
    object_name: str,
    created_by: str | None = None,
    content_hash: str | None = None,
) -> JsonIngestResult:
    created_by = _resolve_created_by(created_by)
    transaction_id = document.transaction.transaction_id
    chunk_index = resolve_message_chunk_index(document)
    total_chunks = int(resolve_total_chunks(document) or 0)
    validation_error = _validate_chunk_document(document)
    if validation_error:
        return JsonIngestResult(
            object_name=object_name,
            transaction_id=transaction_id,
            ingested=False,
            skipped=True,
            skipped_reason=validation_error,
        )

    session_factory = get_session_factory()
    if session_factory is None:
        return JsonIngestResult(
            object_name=object_name,
            transaction_id=transaction_id,
            ingested=False,
            skipped_reason="DATABASE_URL not configured",
        )

    project_code = document.transaction.project_id.strip()
    location_code = primary_location_id(document.transaction.location_id)
    trajectory_count = len(document.trajectories)

    with session_factory() as session:
        if is_chunk_already_received(
            session,
            external_transaction_id=transaction_id,
            chunk_index=chunk_index,
        ):
            existing = load_chunk_session(session, external_transaction_id=transaction_id)
            return JsonIngestResult(
                object_name=object_name,
                transaction_id=transaction_id,
                ingested=False,
                skipped=True,
                skipped_reason=f"Chunk already ingested transaction_id={transaction_id} chunk_index={chunk_index}",
                trans_id=str(existing.trans_id) if existing else None,
            )

        chunk_session = load_chunk_session(session, external_transaction_id=transaction_id)
        if chunk_session is None:
            project = job_trans_store.ensure_project(session, project_code, created_by=created_by)
            proj_id = project.proj_id if project else None
            loc_id = job_trans_store.ensure_trj_loc_id(
                session,
                project_ref=project_code,
                location_index=location_code,
            )
            trans_id = _resolve_trans_id_for_export(transaction_id)
            chunk_session = create_chunk_session(
                session,
                external_transaction_id=transaction_id,
                trans_id=trans_id,
                total_chunks=total_chunks,
                project_code=project_code,
                location_index=location_code,
                proj_id=proj_id,
                loc_id=loc_id,
                object_name=object_name,
                created_by=created_by,
            )
            session.commit()
        else:
            if (
                chunk_session.project_code
                and chunk_session.project_code != project_code
            ) or (
                chunk_session.location_index
                and chunk_session.location_index != location_code
            ):
                return JsonIngestResult(
                    object_name=object_name,
                    transaction_id=transaction_id,
                    ingested=False,
                    skipped=True,
                    skipped_reason="Chunk project_id/location_id mismatch with existing session",
                    trans_id=str(chunk_session.trans_id),
                )
            trans_id = chunk_session.trans_id
            proj_id = chunk_session.proj_id
            loc_id = chunk_session.loc_id

        header_published = chunk_session.header_created or is_dim_job_trans_header_present(
            session,
            trans_id=trans_id,
        )
        if not header_published:
            header = build_header_copy(
                document,
                trans_id=trans_id,
                proj_id=proj_id,
                object_name=object_name,
                created_by=created_by,
                content_sha256=content_hash,
            )
            publish_json_export_batch(
                runtime.pubsub,
                header=header,
                parents=[],
                children=[],
                wait_for_ack=True,
            )
            mark_chunk_header_created(session, session_id=chunk_session.session_id)
            session.commit()
            chunk_session = load_chunk_session(session, external_transaction_id=transaction_id)
            if chunk_session is None:
                raise RuntimeError(f"Chunk session missing after header create: {transaction_id}")
        elif not chunk_session.header_created:
            mark_chunk_header_created(session, session_id=chunk_session.session_id)
            session.commit()
            chunk_session = load_chunk_session(session, external_transaction_id=transaction_id)
            if chunk_session is None:
                raise RuntimeError(f"Chunk session missing after header mark: {transaction_id}")

        trajectory_index_start = chunk_session.trajectories_received + 1
        parents, children = build_job_and_object_copies(
            document,
            trans_id=trans_id,
            loc_id=loc_id,
            created_by=created_by,
            trajectory_index_start=trajectory_index_start,
        )
        write_result = publish_json_export_rows(
            runtime.pubsub,
            parents=parents,
            children=children,
            wait_for_ack=True,
        )

        record_chunk_receipt(
            session,
            chunk_session=chunk_session,
            chunk_index=chunk_index,
            trajectories_ingested=trajectory_count,
        )
        session.commit()
        updated = load_chunk_session(session, external_transaction_id=transaction_id)

    logger.info(
        "JSON export chunk ingest OK %s transaction_id=%s chunk=%s/%s job_rows=%s status=%s",
        object_name,
        transaction_id,
        chunk_index,
        total_chunks,
        write_result.get("job_rows"),
        updated.status if updated else "unknown",
    )
    return JsonIngestResult(
        object_name=object_name,
        transaction_id=transaction_id,
        ingested=True,
        trans_id=str(trans_id),
        job_rows=int(write_result.get("job_rows") or 0),
        object_rows=int(write_result.get("object_rows") or 0),
    )


async def ingest_json_export_document(
    document: ExternalExportDocument,
    *,
    runtime: IngestifyRuntime,
    object_name: str,
    created_by: str | None = None,
    content_hash: str | None = None,
) -> JsonIngestResult:
    created_by = _resolve_created_by(created_by)
    transaction_id = document.transaction.transaction_id
    settings = get_settings()

    if settings.gcs_pubsub_chunk_enabled and is_multi_chunk_export(document):
        return await ingest_json_export_chunk_document(
            document,
            runtime=runtime,
            object_name=object_name,
            created_by=created_by,
            content_hash=content_hash,
        )

    idempotency_enabled = settings.gcs_pubsub_json_idempotency
    session_factory = get_session_factory()
    if session_factory is None:
        return JsonIngestResult(
            object_name=object_name,
            transaction_id=transaction_id,
            ingested=False,
            skipped_reason="DATABASE_URL not configured",
        )

    if idempotency_enabled:
        with session_factory() as session:
            if is_transaction_already_ingested(session, transaction_id=transaction_id):
                return JsonIngestResult(
                    object_name=object_name,
                    transaction_id=transaction_id,
                    ingested=False,
                    skipped=True,
                    skipped_reason=f"Already ingested transaction_id={transaction_id}",
                )
        try:
            trans_id = uuid.UUID(transaction_id)
        except ValueError:
            trans_id = uuid.uuid4()
    else:
        trans_id = uuid.uuid4()
        logger.info(
            "JSON export append mode: new trans_id=%s for transaction_id=%s",
            trans_id,
            transaction_id,
        )

    project_code = document.transaction.project_id.strip()
    location_code = primary_location_id(document.transaction.location_id)

    session = session_factory()
    try:
        project = job_trans_store.ensure_project(session, project_code, created_by=created_by)
        proj_id = project.proj_id if project else None
        loc_id = job_trans_store.ensure_trj_loc_id(
            session,
            project_ref=project_code,
            location_index=location_code,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()

    header = build_header_copy(
        document,
        trans_id=trans_id,
        proj_id=proj_id,
        object_name=object_name,
        created_by=created_by,
        content_sha256=content_hash,
    )
    parents, children = build_job_and_object_copies(
        document,
        trans_id=trans_id,
        loc_id=loc_id,
        created_by=created_by,
    )
    write_result = publish_json_export_batch(
        runtime.pubsub,
        header=header,
        parents=parents,
        children=children,
        wait_for_ack=True,
    )

    logger.info(
        "JSON export ingest OK %s transaction_id=%s job_rows=%s",
        object_name,
        transaction_id,
        write_result.get("job_rows"),
    )
    return JsonIngestResult(
        object_name=object_name,
        transaction_id=transaction_id,
        ingested=True,
        trans_id=str(trans_id),
        job_rows=int(write_result.get("job_rows") or 0),
        object_rows=int(write_result.get("object_rows") or 0),
    )


async def ingest_json_export_from_gcs_event(
    event: GcsJsonIngestEvent,
    *,
    runtime: IngestifyRuntime,
    created_by: str | None = None,
) -> JsonIngestResult:
    try:
        file_bytes = await asyncio.to_thread(
            download_blob_bytes,
            event.bucket,
            event.object_name,
            for_bt_upload=False,
        )
    except Exception as exc:
        logger.exception("GCS download failed for %s", event.object_name)
        return JsonIngestResult(
            object_name=event.object_name,
            transaction_id="",
            ingested=False,
            skipped_reason=f"GCS download failed: {exc}",
        )

    if not file_bytes:
        return JsonIngestResult(
            object_name=event.object_name,
            transaction_id="",
            ingested=False,
            skipped_reason="Empty JSON export file",
        )

    try:
        document = parse_export_document_bytes(file_bytes)
    except Exception as exc:
        return JsonIngestResult(
            object_name=event.object_name,
            transaction_id="",
            ingested=False,
            skipped=True,
            skipped_reason=f"Invalid JSON export: {exc}",
        )

    return await ingest_json_export_document(
        document,
        runtime=runtime,
        object_name=event.object_name,
        created_by=created_by,
        content_hash=content_sha256(file_bytes),
    )


async def ingest_json_export_from_bytes(
    data: bytes,
    *,
    runtime: IngestifyRuntime,
    object_name: str,
    created_by: str | None = None,
) -> JsonIngestResult:
    document = parse_export_document_bytes(data)
    return await ingest_json_export_document(
        document,
        runtime=runtime,
        object_name=object_name,
        created_by=created_by,
        content_hash=content_sha256(data),
    )


def _direct_json_max_bytes() -> int:
    settings = get_settings()
    configured = int(settings.gcs_pubsub_direct_json_max_mb) * 1024 * 1024
    return min(configured, PUBSUB_MAX_MESSAGE_BYTES)


async def ingest_inline_json_export_from_pubsub_bytes(
    data: bytes,
    *,
    runtime: IngestifyRuntime,
    created_by: str | None = None,
) -> JsonIngestResult | None:
    """
    Concept B: message.data is the full JSON export document (no GCS download).

    Returns None when the payload is not an inline export shape (Concept A path).
    """
    payload = try_parse_inline_json_export_payload(data)
    if payload is None:
        return None

    object_name = inline_json_export_object_name_from_payload(payload)
    transaction_id = ""
    transaction = payload.get("transaction")
    if isinstance(transaction, dict):
        transaction_id = str(transaction.get("transaction_id") or "").strip()

    settings = get_settings()
    if not settings.gcs_pubsub_direct_json_enabled:
        logger.info("Inline JSON export rejected (feature disabled): %s", object_name)
        return JsonIngestResult(
            object_name=object_name,
            transaction_id=transaction_id,
            ingested=False,
            skipped=True,
            skipped_reason="Direct JSON export in Pub/Sub is disabled",
        )

    max_bytes = _direct_json_max_bytes()
    if len(data) > max_bytes:
        logger.warning(
            "Inline JSON export too large (%s bytes > %s): %s",
            len(data),
            max_bytes,
            object_name,
        )
        return JsonIngestResult(
            object_name=object_name,
            transaction_id=transaction_id,
            ingested=False,
            skipped=True,
            skipped_reason=(
                f"Inline JSON export exceeds max size ({len(data)} > {max_bytes} bytes); "
                "use GCS upload for large exports"
            ),
        )

    try:
        document = parse_export_document_dict(payload)
    except Exception as exc:
        logger.info("Invalid inline JSON export %s: %s", object_name, exc)
        return JsonIngestResult(
            object_name=object_name,
            transaction_id=transaction_id,
            ingested=False,
            skipped=True,
            skipped_reason=f"Invalid inline JSON export: {exc}",
        )

    object_name = inline_json_export_object_name(document)
    logger.info(
        "Inline JSON export detected (%s bytes, %s trajectories): %s",
        len(data),
        len(document.trajectories),
        object_name,
    )
    return await ingest_json_export_document(
        document,
        runtime=runtime,
        object_name=object_name,
        created_by=created_by,
        content_hash=content_sha256(data),
    )
