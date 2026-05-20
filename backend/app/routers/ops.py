from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.config import get_settings
from app.services.rabbitmq_admin import inspect_dead_letter, queue_health

router = APIRouter(prefix="/api/ops", tags=["ops"])
settings = get_settings()


class QueueHealthResponse(BaseModel):
    broker: str
    available: bool
    errors: list[str]
    queues: list[dict]
    dead_letter_queue: str


class DeadLetterResponse(BaseModel):
    queue: str
    message_count: int
    consumer_count: int
    messages: list[dict]


@router.get("/queue-health", response_model=QueueHealthResponse)
def read_queue_health() -> QueueHealthResponse:
    queues = [
        settings.queue_transaction,
        settings.queue_db,
        settings.queue_status,
        f"{settings.queue_transaction}.retry",
        f"{settings.queue_db}.retry",
        f"{settings.queue_status}.retry",
        settings.queue_dead_letter,
    ]
    payload = queue_health(queues)
    return QueueHealthResponse(**payload)


@router.get("/dlq", response_model=DeadLetterResponse)
def read_dead_letter(limit: int = Query(25, ge=1, le=100)) -> DeadLetterResponse:
    try:
        payload = inspect_dead_letter(limit=limit)
        return DeadLetterResponse(**payload)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Could not inspect dead-letter queue: {exc}") from exc
