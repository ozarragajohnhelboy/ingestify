"""Drop tbl_job_trans.trans_object_id after object rows are parent-linked."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine

DROP_SQL_PATH = Path(__file__).resolve().parent / "migrate_job_trans_drop_trans_object_id.sql"


def _column_exists(conn, *, table: str, column: str) -> bool:
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = :table_name
                  AND column_name = :column_name
                """
            ),
            {"table_name": table, "column_name": column},
        ).scalar()
    )


def _preflight(conn) -> None:
    if not _column_exists(conn, table="tbl_job_trans", column="trans_object_id"):
        print("tbl_job_trans.trans_object_id already dropped.")
        raise SystemExit(0)

    total = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar() or 0
    linked = conn.execute(
        text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NOT NULL")
    ).scalar() or 0
    unlinked = conn.execute(
        text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NULL")
    ).scalar() or 0

    print(f"tbl_job_trans rows: {total}")
    print(f"legacy tbl_job_trans.trans_object_id links: {linked}")
    print(f"unlinked tbl_job_trans (trans_object_id IS NULL): {unlinked}")

    if total and unlinked:
        raise SystemExit(
            "Abort: tbl_job_trans has rows with NULL trans_object_id. "
            "Run run_migrate_trans_object_backfill.py first."
        )


def main() -> None:
    sql = DROP_SQL_PATH.read_text(encoding="utf-8")
    engine = get_engine()
    with engine.begin() as conn:
        _preflight(conn)
        for statement in sql.split(";"):
            chunk = statement.strip()
            if chunk:
                conn.execute(text(chunk))
        print("Migration complete: tbl_job_trans.trans_object_id dropped.")

    with engine.connect() as conn:
        print(
            "tbl_job_trans.trans_object_id:",
            _column_exists(conn, table="tbl_job_trans", column="trans_object_id"),
        )
        print(
            "tbl_trans_object.sequence_index:",
            _column_exists(conn, table="tbl_trans_object", column="sequence_index"),
        )


if __name__ == "__main__":
    main()
