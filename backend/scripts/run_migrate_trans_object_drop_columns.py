"""Drop legacy tbl_job_trans columns after trans_object backfill is complete."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine

MOVED_COLUMNS = ("entry_name", "exit_name", "types", "movement", "count_value")
DROP_SQL_PATH = Path(__file__).resolve().parent / "migrate_trans_object_drop_columns.sql"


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


def _preflight(conn) -> None:
    existing = _column_names(conn)
    present = [col for col in MOVED_COLUMNS if col in existing]
    if not present:
        print("Legacy columns already dropped:", ", ".join(MOVED_COLUMNS))
        linked = conn.execute(
            text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NOT NULL")
        ).scalar()
        total = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar()
        trans_object_rows = conn.execute(text("SELECT COUNT(*) FROM tbl_trans_object")).scalar()
        print(f"tbl_job_trans linked: {linked}/{total}")
        print(f"trans_object rows: {trans_object_rows}")
        raise SystemExit(0)

    total = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar() or 0
    unlinked = conn.execute(
        text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NULL")
    ).scalar() or 0
    trans_object_rows = conn.execute(text("SELECT COUNT(*) FROM tbl_trans_object")).scalar() or 0

    print(f"tbl_job_trans rows: {total}")
    print(f"trans_object rows: {trans_object_rows}")
    print(f"unlinked tbl_job_trans (trans_object_id IS NULL): {unlinked}")
    print(f"columns to drop: {', '.join(present)}")

    if total and unlinked:
        raise SystemExit(
            f"Refusing to drop columns: {unlinked}/{total} tbl_job_trans rows still have "
            "trans_object_id IS NULL. Run run_migrate_trans_object_backfill.py first."
        )


def main() -> None:
    from app.config import get_settings

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.connect() as conn:
        _preflight(conn)

    drop_sql = DROP_SQL_PATH.read_text(encoding="utf-8")
    statements = [
        stmt.strip()
        for stmt in drop_sql.split(";")
        if stmt.strip() and not stmt.strip().startswith("--")
    ]

    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))

    print("Dropped legacy tbl_job_trans columns:", ", ".join(MOVED_COLUMNS))

    with engine.connect() as conn:
        cols = list(
            conn.execute(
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
        )
        print("tbl_job_trans columns now:", cols)


if __name__ == "__main__":
    main()
