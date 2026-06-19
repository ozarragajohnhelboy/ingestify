"""Backfill trans_object from legacy tbl_job_trans columns, then drop moved columns.

Prefer running backfill and drop separately when data is already migrated:
  python scripts/run_migrate_trans_object_backfill.py
  python scripts/run_migrate_trans_object_drop_columns.py
"""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine

MOVED_COLUMNS = ("entry_name", "exit_name", "types", "movement", "count_value")


def _column_names(conn) -> set[str]:
    return set(
        conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'tbl_job_trans'
                """
            )
        ).scalars()
    )


def main() -> None:
    from app.config import get_settings

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        existing = _column_names(conn)
        missing = [col for col in MOVED_COLUMNS if col not in existing]
        if missing:
            print(
                "Legacy columns already dropped; nothing to backfill. "
                f"Missing: {', '.join(missing)}"
            )
            linked = conn.execute(
                text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NOT NULL")
            ).scalar()
            total = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar()
            trans_object_rows = conn.execute(text("SELECT COUNT(*) FROM tbl_trans_object")).scalar()
            print(f"tbl_job_trans linked: {linked}/{total}")
            print(f"trans_object rows: {trans_object_rows}")
            return

        pending = conn.execute(
            text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NULL")
        ).scalar()
        print(f"Rows to backfill: {pending}")

        conn.execute(
            text(
                """
                CREATE TEMP TABLE _trans_object_backfill ON COMMIT DROP AS
                SELECT
                    t.id AS tbl_id,
                    gen_random_uuid() AS trans_object_id,
                    t.trans_id,
                    t.entry_name,
                    t.exit_name,
                    t.movement,
                    t.types::text AS types,
                    t.count_value
                FROM tbl_job_trans t
                WHERE t.trans_object_id IS NULL
                """
            )
        )

        inserted = conn.execute(
            text(
                """
                INSERT INTO tbl_trans_object (
                    trans_object_id, trans_id, entry_name, exit_name, movement, types, count_value
                )
                SELECT
                    trans_object_id, trans_id, entry_name, exit_name, movement, types, count_value
                FROM _trans_object_backfill
                """
            )
        ).rowcount

        conn.execute(
            text(
                """
                UPDATE tbl_job_trans t
                SET trans_object_id = b.trans_object_id
                FROM _trans_object_backfill b
                WHERE t.id = b.tbl_id
                """
            )
        )

        conn.execute(text("DROP INDEX IF EXISTS idx_tbl_job_trans_movement"))
        conn.execute(
            text(
                """
                ALTER TABLE tbl_job_trans
                    DROP COLUMN IF EXISTS entry_name,
                    DROP COLUMN IF EXISTS exit_name,
                    DROP COLUMN IF EXISTS types,
                    DROP COLUMN IF EXISTS movement,
                    DROP COLUMN IF EXISTS count_value
                """
            )
        )

    print(f"Backfilled trans_object rows: {inserted}")
    print("Dropped legacy tbl_job_trans columns:", ", ".join(MOVED_COLUMNS))

    with engine.connect() as conn:
        cols = conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'tbl_job_trans'
                ORDER BY ordinal_position
                """
            )
        ).scalars()
        print("tbl_job_trans columns now:", list(cols))
        print("tbl_trans_object rows:", conn.execute(text("SELECT COUNT(*) FROM tbl_trans_object")).scalar())


if __name__ == "__main__":
    main()
