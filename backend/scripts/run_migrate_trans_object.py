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
        trans_object_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        trans_id UUID NOT NULL REFERENCES dim_job_trans (trans_id) ON DELETE CASCADE,
        job_trans_id UUID REFERENCES tbl_job_trans (id) ON DELETE CASCADE,
        entry_name VARCHAR,
        exit_name VARCHAR,
        movement VARCHAR,
        types TEXT,
        count_value INTEGER,
        speed DOUBLE PRECISION
    )
    """,
    "ALTER TABLE tbl_trans_object ADD COLUMN IF NOT EXISTS job_trans_id UUID",
    """
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'fk_tbl_trans_object_job_trans_id'
        ) THEN
            ALTER TABLE tbl_trans_object
                ADD CONSTRAINT fk_tbl_trans_object_job_trans_id
                FOREIGN KEY (job_trans_id)
                REFERENCES tbl_job_trans (id)
                ON DELETE CASCADE
                NOT VALID;
        END IF;
    END $$
    """,
    "CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_trans_id ON tbl_trans_object (trans_id)",
    "CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_trans_id ON tbl_trans_object (job_trans_id)",
    "CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_movement ON tbl_trans_object (movement)",
    "ALTER TABLE tbl_job_trans ADD COLUMN IF NOT EXISTS trans_object_id UUID",
    """
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'fk_tbl_job_trans_trans_object_id'
        ) THEN
            ALTER TABLE tbl_job_trans
                ADD CONSTRAINT fk_tbl_job_trans_trans_object_id
                FOREIGN KEY (trans_object_id)
                REFERENCES tbl_trans_object (trans_object_id)
                ON DELETE SET NULL;
        END IF;
    END $$
    """,
    (
        "CREATE INDEX IF NOT EXISTS idx_tbl_job_trans_trans_object_id "
        "ON tbl_job_trans (trans_object_id)"
    ),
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
                      AND table_name = 'tbl_job_trans'
                      AND column_name = 'trans_object_id'
                )
                """
            )
        ).scalar()
    print("tbl_trans_object table:", bool(tbl_trans_object))
    print("tbl_job_trans.trans_object_id:", bool(col))


if __name__ == "__main__":
    main()
