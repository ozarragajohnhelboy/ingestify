"""Republish MetroCount jobs stuck in db_queued after a worker DB outage."""
from __future__ import annotations

from sqlalchemy import select

from app.config import get_settings
from app.db import get_session_factory
from app.models.generator import DimJobTrans
from app.services.async_contracts import AsyncJobEnvelope, AsyncJobType
from app.services.rabbitmq_client import publish_message


def main() -> None:
    settings = get_settings()
    session = get_session_factory()()
    try:
        rows = session.scalars(
            select(DimJobTrans).where(
                DimJobTrans.source == "mc",
                DimJobTrans.payload["status"].astext == "db_queued",
                DimJobTrans.payload["job_type"].astext == AsyncJobType.METROCOUNT_PROCESS.value,
            )
        ).all()

        republished = 0
        for row in rows:
            payload = row.payload or {}
            envelope = AsyncJobEnvelope(
                job_id=str(row.trans_id),
                job_type=AsyncJobType.METROCOUNT_PROCESS,
                correlation_id=str(payload.get("request_id") or ""),
                idempotency_key=str(payload.get("idempotency_key") or ""),
            )
            publish_message(settings.queue_db, envelope.model_dump(mode="json"))
            republished += 1
            print(f"republished {row.trans_id} ({payload.get('filename')})")

        print(f"done — republished {republished} job(s)")
    finally:
        session.close()


if __name__ == "__main__":
    main()
