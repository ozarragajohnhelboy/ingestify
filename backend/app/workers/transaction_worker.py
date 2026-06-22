from __future__ import annotations

import json
import logging
import time

from app.config import get_settings
from app.db import get_session_factory
from app.services.async_contracts import AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.async_jobs import (
    find_completed_async_job_by_idempotency_key,
    get_async_job,
    get_async_job_payload,
    set_async_job_status,
)
from app.services.rabbitmq_client import ensure_topology, open_connection, publish_message
from app.services.worker_failures import record_failure_and_maybe_requeue

logger = logging.getLogger(__name__)


def _validate_payload(envelope: AsyncJobEnvelope, payload: dict) -> None:
    if envelope.job_type.value == "metrocount_process":
        if not payload.get("filename") or not payload.get("content_b64"):
            raise ValueError("MetroCount payload missing filename/content")
    elif envelope.job_type.value == "trj_ingest":
        if not payload.get("project_id") or not payload.get("location_id"):
            raise ValueError("TRJ payload missing project_id/location_id")
    elif envelope.job_type.value == "upload_plot":
        if not payload.get("gcs_uri") or not payload.get("object_name"):
            raise ValueError("Plot payload missing gcs_uri/object_name")
    elif envelope.job_type.value == "upload_plot_bulk":
        items = payload.get("items")
        if not isinstance(items, list) or not items:
            raise ValueError("Plot bulk payload missing items")


def main() -> None:
    settings = get_settings()
    while True:
        try:
            connection = open_connection()
            channel = connection.channel()
            ensure_topology(channel)
            channel.basic_qos(prefetch_count=max(1, int(settings.worker_prefetch_transaction)))

            logger.info("Transaction worker listening on %s", settings.queue_transaction)

            def _on_message(ch, method, _properties, body):
                session = get_session_factory()()
                try:
                    envelope = AsyncJobEnvelope.model_validate(json.loads(body.decode("utf-8")))
                    current = get_async_job(session, job_id=envelope.job_id)
                    if current is not None and current.status == AsyncJobStatus.COMPLETED.value:
                        ch.basic_ack(delivery_tag=method.delivery_tag)
                        return
                    if current is not None and current.status in {AsyncJobStatus.CANCELED.value, AsyncJobStatus.FAILED.value}:
                        ch.basic_ack(delivery_tag=method.delivery_tag)
                        return
                    if current is not None and current.status == AsyncJobStatus.CANCELING.value:
                        set_async_job_status(
                            session,
                            job_id=envelope.job_id,
                            status=AsyncJobStatus.CANCELED,
                            error="TRJ processing was canceled before database work started.",
                        )
                        session.commit()
                        ch.basic_ack(delivery_tag=method.delivery_tag)
                        return

                    if envelope.job_type != AsyncJobType.TRJ_INGEST:
                        duplicate = find_completed_async_job_by_idempotency_key(
                            session,
                            idempotency_key=envelope.idempotency_key,
                            exclude_job_id=envelope.job_id,
                        )
                        if duplicate is not None:
                            duplicate_result = duplicate.payload.get("result") if duplicate.payload else None
                            set_async_job_status(
                                session,
                                job_id=envelope.job_id,
                                status=AsyncJobStatus.COMPLETED,
                                result=duplicate_result,
                            )
                            session.commit()
                            ch.basic_ack(delivery_tag=method.delivery_tag)
                            return

                    payload = get_async_job_payload(session, job_id=envelope.job_id)
                    _validate_payload(envelope, payload)
                    set_async_job_status(session, job_id=envelope.job_id, status=AsyncJobStatus.DB_QUEUED)
                    session.commit()
                    try:
                        publish_message(settings.queue_db, envelope.model_dump(mode="json"))
                    except Exception as publish_exc:
                        logger.exception("Transaction worker failed to publish to DB queue")
                        record_failure_and_maybe_requeue(
                            session,
                            job_id=envelope.job_id,
                            stage="transaction",
                            exc=publish_exc,
                            payload=envelope.model_dump(mode="json"),
                            republish_queue=settings.queue_transaction,
                        )
                        ch.basic_ack(delivery_tag=method.delivery_tag)
                        return
                    ch.basic_ack(delivery_tag=method.delivery_tag)
                except Exception as exc:
                    logger.exception("Transaction worker failed")
                    session.rollback()
                    try:
                        payload = json.loads(body.decode("utf-8"))
                        envelope = AsyncJobEnvelope.model_validate(payload)
                        record_failure_and_maybe_requeue(
                            session,
                            job_id=envelope.job_id,
                            stage="transaction",
                            exc=exc,
                            payload=envelope.model_dump(mode="json"),
                            republish_queue=settings.queue_transaction,
                        )
                    except Exception:
                        session.rollback()
                        logger.exception("Transaction worker failure handling error")
                    ch.basic_ack(delivery_tag=method.delivery_tag)
                finally:
                    session.close()

            channel.basic_consume(queue=settings.queue_transaction, on_message_callback=_on_message)
            channel.start_consuming()
        except Exception:
            logger.exception("Transaction worker connection loop failed; reconnecting")
            time.sleep(3)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    main()
