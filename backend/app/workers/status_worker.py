from __future__ import annotations

import json
import logging
import time

from app.config import get_settings
from app.db import get_session_factory
from app.services.async_contracts import AsyncJobStatus
from app.services.async_jobs import get_async_job, set_async_job_status
from app.services.rabbitmq_client import ensure_topology, open_connection
from app.services.worker_failures import record_failure_and_maybe_requeue

logger = logging.getLogger(__name__)


def main() -> None:
    settings = get_settings()
    while True:
        try:
            connection = open_connection()
            channel = connection.channel()
            ensure_topology(channel)
            channel.basic_qos(prefetch_count=max(1, int(settings.worker_prefetch_status)))

            logger.info("Status worker listening on %s", settings.queue_status)

            def _on_message(ch, method, _properties, body):
                session = get_session_factory()()
                try:
                    msg = json.loads(body.decode("utf-8"))
                    job_id = str(msg.get("job_id") or "")
                    if not job_id:
                        raise ValueError("Missing job_id")

                    current = get_async_job(session, job_id=job_id)
                    if current is not None and current.status == AsyncJobStatus.COMPLETED.value:
                        ch.basic_ack(delivery_tag=method.delivery_tag)
                        return

                    if bool(msg.get("success")):
                        set_async_job_status(
                            session,
                            job_id=job_id,
                            status=AsyncJobStatus.COMPLETED,
                            result=msg.get("result"),
                        )
                    else:
                        set_async_job_status(
                            session,
                            job_id=job_id,
                            status=AsyncJobStatus.FAILED,
                            error=str(msg.get("error") or "Unknown async job failure"),
                            retry_reason=msg.get("retry_reason"),
                            error_code=msg.get("error_code"),
                            error_stage=msg.get("error_stage"),
                        )
                    session.commit()
                    ch.basic_ack(delivery_tag=method.delivery_tag)
                except Exception as exc:
                    logger.exception("Status worker failed")
                    session.rollback()
                    try:
                        payload = json.loads(body.decode("utf-8"))
                        job_id = str(payload.get("job_id") or "")
                        if job_id:
                            record_failure_and_maybe_requeue(
                                session,
                                job_id=job_id,
                                stage="status",
                                exc=exc,
                                payload=payload,
                                republish_queue=settings.queue_status,
                            )
                    except Exception:
                        session.rollback()
                        logger.exception("Status worker failure handling error")
                    ch.basic_ack(delivery_tag=method.delivery_tag)
                finally:
                    session.close()

            channel.basic_consume(queue=settings.queue_status, on_message_callback=_on_message)
            channel.start_consuming()
        except Exception:
            logger.exception("Status worker connection loop failed; reconnecting")
            time.sleep(3)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    main()
