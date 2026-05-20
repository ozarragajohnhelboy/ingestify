from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.engine import Connection


def ensure_async_job_indexes(conn: Connection) -> int:
    statements = [
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_async_idem_created_at
        ON dim_job_trans (((payload->>'idempotency_key')), created_at DESC)
        WHERE source = 'async_job'
        """,
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_async_status_created_at
        ON dim_job_trans (((payload->>'status')), created_at DESC)
        WHERE source = 'async_job'
        """,
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_async_source_created_at
        ON dim_job_trans (source, created_at DESC)
        WHERE source = 'async_job'
        """,
    ]

    for stmt in statements:
        conn.execute(text(stmt))

    return len(statements)
