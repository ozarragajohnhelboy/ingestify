"""Apply migrate_trans_object.sql using app DB settings (Secret Manager or DATABASE_URL)."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine

STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS tbl_trans_object (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        job_txn_id UUID NOT NULL REFERENCES tbl_job_trans (id) ON DELETE CASCADE,
        entry_name VARCHAR,
        exit_name VARCHAR,
        movement VARCHAR,
        confidence_value DOUBLE PRECISION,
        types TEXT,
        vehicle_type_id UUID,
        count_value INTEGER,
        speed DOUBLE PRECISION
    )
    """,
    "ALTER TABLE tbl_trans_object ADD COLUMN IF NOT EXISTS confidence_value DOUBLE PRECISION",
    "CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_txn_id ON tbl_trans_object (job_txn_id)",
    "CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_movement ON tbl_trans_object (movement)",
    "CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_vehicle_type_id ON tbl_trans_object (vehicle_type_id)",
]


def main() -> None:
    from app.config import get_settings

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        for stmt in STATEMENTS:
            conn.execute(text(stmt))
            print("OK:", stmt.strip().split("\n")[0][:72])

    with engine.connect() as conn:
        tbl_trans_object = conn.execute(
            text("SELECT to_regclass('public.tbl_trans_object') IS NOT NULL")
        ).scalar()
        col = conn.execute(
            text(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'tbl_trans_object'
                      AND column_name = 'id'
                )
                """
            )
        ).scalar()
    print("tbl_trans_object table:", bool(tbl_trans_object))
    print("tbl_trans_object.id:", bool(col))


if __name__ == "__main__":
    main()
