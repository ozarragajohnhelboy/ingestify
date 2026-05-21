from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from app.config import get_settings
from app.services.rabbitmq_admin import queue_health

router = APIRouter(prefix="/api/ops", tags=["ops"])
settings = get_settings()


class QueueHealthResponse(BaseModel):
    broker: str
    available: bool
    errors: list[str]
    queues: list[dict]


@router.get("/queue-health", response_model=QueueHealthResponse)
def read_queue_health() -> QueueHealthResponse:
    queues = [
        settings.queue_transaction,
        settings.queue_db,
        settings.queue_status,
    ]
    payload = queue_health(queues)
    return QueueHealthResponse(**payload)
