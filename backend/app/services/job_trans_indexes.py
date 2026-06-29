from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.engine import Connection


def ensure_job_trans_indexes(conn: Connection) -> int:
    """Indexes for dim_job_trans lookups (MetroCount idempotency/status)."""
    statements = [
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_mc_idem_created_at
        ON dim_job_trans (((payload->>'idempotency_key')), created_at DESC)
        WHERE source = 'mc'
        """,
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_mc_status_created_at
        ON dim_job_trans (((payload->>'status')), created_at DESC)
        WHERE source = 'mc'
        """,
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_mc_source_created_at
        ON dim_job_trans (source, created_at DESC)
        WHERE source = 'mc'
        """,
    ]

    for stmt in statements:
        conn.execute(text(stmt))

    return len(statements)
