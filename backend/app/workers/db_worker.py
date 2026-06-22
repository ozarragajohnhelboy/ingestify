from __future__ import annotations

import base64
import hashlib
import json
import logging
import time

from sqlalchemy import text

from app.config import get_settings
from app.db import get_session_factory
from app.services.async_contracts import AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.async_jobs import (
    find_completed_async_job_by_idempotency_key,
    get_async_job,
    get_async_job_payload,
    is_async_job_cancel_requested,
    set_async_job_progress,
    set_async_job_status,
)
from app.services.metrocount_jobs import process_metrocount_payload
from app.services.rabbitmq_client import ensure_topology, open_connection, publish_message
from app.services.trj_ingest import ingest_trj_files_to_database
from app.services.bt_plot_bulk import execute_bt_plot_bulk
from app.services.upload_plot_jobs import execute_plot_job
from app.services.worker_failures import failure_status_message, record_failure_and_maybe_requeue

logger = logging.getLogger(__name__)


def _trj_job_lock_keys(job_id: str) -> tuple[int, int]:
    digest = hashlib.sha256(job_id.encode("utf-8")).digest()

    def _signed_int32(raw: bytes) -> int:
        value = int.from_bytes(raw, byteorder="big", signed=False)
        return value - 2**32 if value >= 2**31 else value

    return _signed_int32(digest[:4]), _signed_int32(digest[4:8])


def _try_acquire_trj_job_lock(session, job_id: str) -> tuple[bool, tuple[int, int]]:
    key1, key2 = _trj_job_lock_keys(job_id)
    acquired = session.execute(
        text("SELECT pg_try_advisory_lock(:key1, :key2)"),
        {"key1": key1, "key2": key2},
    ).scalar()
    return bool(acquired), (key1, key2)


def _release_trj_job_lock(session, keys: tuple[int, int] | None) -> None:
    if keys is None:
        return
    try:
        session.execute(
            text("SELECT pg_advisory_unlock(:key1, :key2)"),
            {"key1": keys[0], "key2": keys[1]},
        )
    except Exception:
        logger.exception("Failed to release TRJ advisory lock")


def _record_job_progress(job_id: str, progress: dict, *, label: str) -> None:
    session = get_session_factory()()
    try:
        set_async_job_progress(session, job_id=job_id, progress=progress)
        session.commit()
    except Exception:
        session.rollback()
        logger.exception("%s progress update failed for job %s", label, job_id)
    finally:
        session.close()


def _record_trj_progress(job_id: str, progress: dict) -> None:
    _record_job_progress(job_id, progress, label="TRJ")


def _trj_cancel_requested(job_id: str) -> bool:
    session = get_session_factory()()
    try:
        return is_async_job_cancel_requested(session, job_id=job_id)
    except Exception:
        logger.exception("TRJ cancel check failed for job %s", job_id)
        return False
    finally:
        session.close()


def _terminal_cancel_status(payload: dict | None) -> AsyncJobStatus:
    if (payload or {}).get("cancel_terminal_status") == AsyncJobStatus.FAILED.value:
        return AsyncJobStatus.FAILED
    return AsyncJobStatus.CANCELED


def _terminal_cancel_error(payload: dict | None, default: str) -> str:
    return str((payload or {}).get("cancel_reason") or default)


def _complete_trj_job(job_id: str, result: dict) -> None:
    last_exc: Exception | None = None
    for attempt in range(3):
        session = get_session_factory()()
        try:
            set_async_job_status(
                session,
                job_id=job_id,
                status=AsyncJobStatus.COMPLETED,
                result=result,
            )
            session.commit()
            return
        except Exception as exc:
            last_exc = exc
            session.rollback()
            logger.exception("TRJ completion update failed for job %s", job_id)
            time.sleep(1 + attempt)
        finally:
            session.close()
    if last_exc:
        raise last_exc


def _process_job(envelope: AsyncJobEnvelope) -> dict:
    session = get_session_factory()()
    trj_lock_keys: tuple[int, int] | None = None
    try:
        current = get_async_job(session, job_id=envelope.job_id)
        if current is not None and current.status == AsyncJobStatus.COMPLETED.value:
            return current.payload.get("result") if current.payload else {}
        if current is not None and current.status in {AsyncJobStatus.CANCELED.value, AsyncJobStatus.FAILED.value}:
            return {}

        if envelope.job_type == AsyncJobType.TRJ_INGEST:
            acquired, lock_keys = _try_acquire_trj_job_lock(session, envelope.job_id)
            if not acquired:
                logger.info("Skipping duplicate concurrent TRJ DB message for job %s", envelope.job_id)
                session.rollback()
                return {}
            trj_lock_keys = lock_keys
            if _trj_cancel_requested(envelope.job_id):
                current_payload = current.payload if current is not None else {}
                set_async_job_status(
                    session,
                    job_id=envelope.job_id,
                    status=_terminal_cancel_status(current_payload),
                    error=_terminal_cancel_error(
                        current_payload,
                        "TRJ processing was canceled before database work started.",
                    ),
                )
                session.commit()
                return {}

        if envelope.job_type != AsyncJobType.TRJ_INGEST:
            duplicate = find_completed_async_job_by_idempotency_key(
                session,
                idempotency_key=envelope.idempotency_key,
                exclude_job_id=envelope.job_id,
            )
            if duplicate is not None:
                duplicate_result = duplicate.payload.get("result") if duplicate.payload else None
                set_async_job_status(session, job_id=envelope.job_id, status=AsyncJobStatus.COMPLETED, result=duplicate_result)
                session.commit()
                return duplicate_result or {}

        set_async_job_status(session, job_id=envelope.job_id, status=AsyncJobStatus.DB_PROCESSING)
        session.commit()
        payload = get_async_job_payload(session, job_id=envelope.job_id)
        created_by: str | None = payload.get("created_by") or (getattr(current, "created_by", None) if current else None)

        if envelope.job_type == AsyncJobType.METROCOUNT_PROCESS:
            payload_bytes = base64.b64decode(str(payload.get("content_b64") or "").encode("ascii"))
            result = process_metrocount_payload(
                session,
                filename=str(payload.get("filename") or ""),
                payload=payload_bytes,
                project_ref=payload.get("project_ref"),
                movement_dir_1=payload.get("movement_dir_1"),
                movement_dir_2=payload.get("movement_dir_2"),
                movement_override=payload.get("movement_override"),
                request_id=envelope.correlation_id,
                created_by=created_by,
                job_trans_id=envelope.job_id,
                progress_callback=lambda progress: _record_job_progress(
                    envelope.job_id,
                    progress,
                    label="MetroCount",
                ),
            )
            session.commit()
            return result

        if envelope.job_type == AsyncJobType.TRJ_INGEST:
            try:
                result = ingest_trj_files_to_database(
                    session,
                    project_id=str(payload.get("project_id") or ""),
                    location_id=str(payload.get("location_id") or ""),
                    source_prefix=payload.get("source_prefix"),
                    source_prefixes=payload.get("source_prefixes"),
                    progress_callback=lambda progress: _record_trj_progress(envelope.job_id, progress),
                    cancel_check=lambda: _trj_cancel_requested(envelope.job_id),
                    created_by=created_by,
                )
            except InterruptedError as exc:
                session.rollback()
                try:
                    cancel_payload = get_async_job_payload(session, job_id=envelope.job_id)
                except Exception:
                    cancel_payload = payload
                set_async_job_status(
                    session,
                    job_id=envelope.job_id,
                    status=_terminal_cancel_status(cancel_payload),
                    error=_terminal_cancel_error(cancel_payload, str(exc) or "TRJ processing was canceled."),
                )
                session.commit()
                return {}
            if _trj_cancel_requested(envelope.job_id):
                session.rollback()
                try:
                    cancel_payload = get_async_job_payload(session, job_id=envelope.job_id)
                except Exception:
                    cancel_payload = payload
                set_async_job_status(
                    session,
                    job_id=envelope.job_id,
                    status=_terminal_cancel_status(cancel_payload),
                    error=_terminal_cancel_error(
                        cancel_payload,
                        "TRJ processing was canceled before commit. No database rows were saved.",
                    ),
                )
                session.commit()
                return {}
            session.commit()
            _complete_trj_job(envelope.job_id, result)
            return result

        if envelope.job_type == AsyncJobType.UPLOAD_PLOT:
            plot_bytes = None
            if payload.get("content_b64"):
                from app.services.bt_upload_validate import decode_validation_b64

                plot_bytes = decode_validation_b64(str(payload.get("content_b64")))
            result = execute_plot_job(
                gcs_uri=str(payload.get("gcs_uri") or ""),
                object_name=str(payload.get("object_name") or ""),
                destination_prefix=str(payload.get("destination_prefix") or ""),
                plot_project_code=payload.get("plot_project_code"),
                created_by=created_by,
                file_bytes=plot_bytes,
            )
            session.commit()
            return result

        if envelope.job_type == AsyncJobType.UPLOAD_PLOT_BULK:
            result = execute_bt_plot_bulk(
                items=list(payload.get("items") or []),
                destination_prefix=str(payload.get("destination_prefix") or ""),
                plot_project_code=payload.get("plot_project_code"),
                created_by=created_by,
            )
            session.commit()
            return result

        raise ValueError(f"Unsupported job type: {envelope.job_type}")
    except Exception:
        session.rollback()
        raise
    finally:
        _release_trj_job_lock(session, trj_lock_keys)
        session.close()


def main() -> None:
    settings = get_settings()
    while True:
        try:
            connection = open_connection()
            channel = connection.channel()
            ensure_topology(channel)
            channel.basic_qos(prefetch_count=max(1, int(settings.worker_prefetch_db)))

            logger.info("DB worker listening on %s", settings.queue_db)

            def _on_message(ch, method, _properties, body):
                try:
                    envelope = AsyncJobEnvelope.model_validate(json.loads(body.decode("utf-8")))
                    result = _process_job(envelope)
                    if envelope.job_type == AsyncJobType.TRJ_INGEST:
                        try:
                            ch.basic_ack(delivery_tag=method.delivery_tag)
                        except Exception:
                            logger.exception(
                                "TRJ job %s finished, but RabbitMQ ack failed; broker may redeliver.",
                                envelope.job_id,
                            )
                        return
                    status_msg = {
                        "job_id": envelope.job_id,
                        "job_type": envelope.job_type.value,
                        "correlation_id": envelope.correlation_id,
                        "success": True,
                        "result": result,
                        "error": None,
                    }
                    publish_message(settings.queue_status, status_msg)
                    ch.basic_ack(delivery_tag=method.delivery_tag)
                except Exception as exc:
                    logger.exception("DB worker failed")
                    session = get_session_factory()()
                    try:
                        payload = json.loads(body.decode("utf-8"))
                        envelope = AsyncJobEnvelope.model_validate(payload)
                        current = get_async_job(session, job_id=envelope.job_id)
                        if (
                            envelope.job_type == AsyncJobType.TRJ_INGEST
                            and current is not None
                            and current.status in {
                                AsyncJobStatus.COMPLETED.value,
                                AsyncJobStatus.CANCELED.value,
                                AsyncJobStatus.FAILED.value,
                            }
                        ):
                            session.rollback()
                            ch.basic_ack(delivery_tag=method.delivery_tag)
                            return
                        requeued = record_failure_and_maybe_requeue(
                            session,
                            job_id=envelope.job_id,
                            stage="db",
                            exc=exc,
                            payload=envelope.model_dump(mode="json"),
                            republish_queue=settings.queue_db,
                        )
                        if not requeued:
                            retry_count = int(payload.get("retry_count") or 0) + 1
                            publish_message(
                                settings.queue_status,
                                failure_status_message(envelope, exc=exc, stage="db", retry_count=retry_count),
                            )
                    except Exception:
                        session.rollback()
                        logger.exception("DB worker failure handling error")
                    finally:
                        session.close()
                    ch.basic_ack(delivery_tag=method.delivery_tag)

            channel.basic_consume(queue=settings.queue_db, on_message_callback=_on_message)
            channel.start_consuming()
        except Exception:
            logger.exception("DB worker connection loop failed; reconnecting")
            time.sleep(3)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    main()
