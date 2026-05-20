from __future__ import annotations

import json
import logging
import time

from app.config import get_settings
from app.db import get_session_factory
from app.services.async_contracts import AsyncJobStatus
from app.services.async_jobs import get_async_job, set_async_job_status
from app.services.rabbitmq_client import ensure_topology, open_connection, publish_dead, publish_retry
from app.services.worker_observability import merge_failure_payload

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
                        )
                    session.commit()
                    ch.basic_ack(delivery_tag=method.delivery_tag)
                except Exception as exc:
                    logger.exception("Status worker failed")
                    session.rollback()
                    try:
                        payload = json.loads(body.decode("utf-8"))
                        retry_count = int(payload.get("retry_count") or 0) + 1
                        retry_payload = merge_failure_payload(
                            payload,
                            stage="status",
                            exc=exc,
                            retry_count=retry_count,
                        )
                        if retry_count <= int(settings.worker_max_retries):
                            publish_retry(settings.queue_status, retry_payload)
                        else:
                            publish_dead(retry_payload, error=str(exc))
                    except Exception:
                        logger.exception("Status worker failure routing error")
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
