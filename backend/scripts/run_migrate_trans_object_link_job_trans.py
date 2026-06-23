"""Add FK: tbl_trans_object.trans_object_id -> tbl_job_trans.id."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine

SQL_PATH = Path(__file__).resolve().parent / "migrate_trans_object_link_job_trans.sql"


def _preflight(conn) -> None:
    orphan = conn.execute(
        text(
            """
            SELECT COUNT(*)
            FROM tbl_trans_object o
            LEFT JOIN tbl_job_trans t ON o.trans_object_id = t.id
            WHERE t.id IS NULL
            """
        )
    ).scalar() or 0
    if orphan:
        raise SystemExit(
            f"Abort: {orphan} tbl_trans_object rows have no matching tbl_job_trans.id. "
            "Repoint trans_object_id to tbl_job_trans.id first."
        )

    missing = conn.execute(
        text(
            """
            SELECT COUNT(*)
            FROM tbl_job_trans t
            LEFT JOIN tbl_trans_object o
              ON o.trans_id = t.trans_id AND o.trans_object_id = t.id
            WHERE o.trans_object_id IS NULL
            """
        )
    ).scalar() or 0
    if missing:
        print(f"Warning: {missing} tbl_job_trans rows have no tbl_trans_object row.")


def main() -> None:
    from app.config import get_settings

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    sql = SQL_PATH.read_text(encoding="utf-8")
    with engine.begin() as conn:
        _preflight(conn)
        conn.execute(text(sql))
        print("Migration complete: tbl_trans_object linked to tbl_job_trans.id.")

    with engine.connect() as conn:
        fks = conn.execute(
            text(
                """
                SELECT tc.constraint_name, kcu.column_name,
                       ccu.table_name AS foreign_table, ccu.column_name AS foreign_column
                FROM information_schema.table_constraints tc
                JOIN information_schema.key_column_usage kcu
                  ON tc.constraint_name = kcu.constraint_name
                JOIN information_schema.constraint_column_usage ccu
                  ON ccu.constraint_name = tc.constraint_name
                WHERE tc.table_name = 'tbl_trans_object'
                  AND tc.constraint_type = 'FOREIGN KEY'
                ORDER BY tc.constraint_name
                """
            )
        ).fetchall()
        print("tbl_trans_object FKs:", fks)


if __name__ == "__main__":
    main()
