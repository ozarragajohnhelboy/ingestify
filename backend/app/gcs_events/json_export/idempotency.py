"""Idempotency checks for external JSON export ingest."""
from __future__ import annotations

import uuid

from sqlalchemy import text
from sqlalchemy.orm import Session


def is_transaction_already_ingested(session: Session, *, transaction_id: str) -> bool:
    try:
        trans_uuid = uuid.UUID(str(transaction_id).strip())
    except ValueError:
        return False
    row = session.execute(
        text(
            """
            SELECT 1
            FROM dim_job_trans
            WHERE trans_id = :trans_id
              AND source = 'external_json_export'
            LIMIT 1
            """
        ),
        {"trans_id": trans_uuid},
    ).scalar()
    return row is not None


def is_dim_job_trans_header_present(session: Session, *, trans_id: uuid.UUID) -> bool:
    row = session.execute(
        text(
            """
            SELECT 1
            FROM dim_job_trans
            WHERE trans_id = :trans_id
              AND source = 'external_json_export'
            LIMIT 1
            """
        ),
        {"trans_id": trans_id},
    ).scalar()
    return row is not None
