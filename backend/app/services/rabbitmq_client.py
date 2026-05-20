from __future__ import annotations

import json
import logging
import time
from typing import Any

from app.config import get_settings

logger = logging.getLogger(__name__)


def _import_pika():
    try:
        import pika

        return pika
    except Exception as exc:
        raise RuntimeError("pika is required for async jobs. Install backend dependencies.") from exc


def _connection_parameters():
    settings = get_settings()
    pika = _import_pika()
    params = pika.URLParameters(settings.rabbitmq_url)
    params.heartbeat = int(settings.rabbitmq_heartbeat_sec)
    params.blocked_connection_timeout = int(settings.rabbitmq_blocked_connection_timeout_sec)
    params.connection_attempts = int(settings.rabbitmq_connection_attempts)
    params.retry_delay = int(settings.rabbitmq_retry_delay_sec)
    params.socket_timeout = int(settings.rabbitmq_socket_timeout_sec)
    return params


def get_retry_queue_name(queue_name: str) -> str:
    return f"{queue_name}.retry"


def ensure_topology(channel) -> None:
    settings = get_settings()
    dead_exchange = "ingest.dead"
    channel.exchange_declare(exchange=dead_exchange, exchange_type="direct", durable=True)

    channel.queue_declare(queue=settings.queue_dead_letter, durable=True)
    channel.queue_bind(exchange=dead_exchange, queue=settings.queue_dead_letter, routing_key="dead")

    for q in (settings.queue_transaction, settings.queue_db, settings.queue_status):
        channel.queue_declare(
            queue=q,
            durable=True,
            arguments={
                "x-dead-letter-exchange": dead_exchange,
                "x-dead-letter-routing-key": "dead",
            },
        )
        channel.queue_declare(
            queue=get_retry_queue_name(q),
            durable=True,
            arguments={
                "x-dead-letter-exchange": "",
                "x-dead-letter-routing-key": q,
                "x-message-ttl": int(settings.worker_retry_delay_ms),
            },
        )


def open_connection(max_attempts: int = 5):
    pika = _import_pika()
    params = _connection_parameters()
    last_exc: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            return pika.BlockingConnection(params)
        except Exception as exc:
            last_exc = exc
            logger.warning("RabbitMQ connection attempt %s/%s failed: %s", attempt, max_attempts, exc)
            if attempt < max_attempts:
                time.sleep(min(5, attempt))
    raise RuntimeError(f"Unable to connect to RabbitMQ after {max_attempts} attempts: {last_exc}")


def _publish_raw(channel, queue_name: str, payload: dict[str, Any]) -> None:
    pika = _import_pika()
    channel.basic_publish(
        exchange="",
        routing_key=queue_name,
        body=json.dumps(payload, default=str).encode("utf-8"),
        properties=pika.BasicProperties(delivery_mode=2),
    )


def publish_message(queue_name: str, payload: dict[str, Any]) -> None:
    connection = open_connection()
    try:
        channel = connection.channel()
        ensure_topology(channel)
        _publish_raw(channel, queue_name, payload)
    finally:
        connection.close()


def publish_retry(queue_name: str, payload: dict[str, Any]) -> None:
    connection = open_connection()
    try:
        channel = connection.channel()
        ensure_topology(channel)
        _publish_raw(channel, get_retry_queue_name(queue_name), payload)
    finally:
        connection.close()


def publish_dead(payload: dict[str, Any], *, error: str) -> None:
    settings = get_settings()
    message = {**payload, "dead_letter_error": error}
    connection = open_connection()
    try:
        channel = connection.channel()
        ensure_topology(channel)
        _publish_raw(channel, settings.queue_dead_letter, message)
    finally:
        connection.close()


def ensure_topology_online() -> None:
    connection = open_connection(max_attempts=2)
    try:
        channel = connection.channel()
        ensure_topology(channel)
    finally:
        connection.close()
