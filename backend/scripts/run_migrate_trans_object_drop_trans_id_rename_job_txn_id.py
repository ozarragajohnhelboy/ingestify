"""Drop tbl_trans_object.trans_id; rename trans_object_id -> job_txn_id."""
from __future__ import annotations

import os
import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
_REPO_ROOT = _BACKEND_ROOT.parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))


def _load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


for candidate in (_REPO_ROOT / ".env", _BACKEND_ROOT / ".env", Path.cwd() / ".env"):
    _load_env_file(candidate)

from sqlalchemy import text
from sqlalchemy.engine import make_url

from app.db import get_engine

SQL_PATH = Path(__file__).resolve().parent / "migrate_trans_object_drop_trans_id_rename_job_txn_id.sql"


def _column_exists(conn, *, table: str, column: str) -> bool:
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = :table
                  AND column_name = :column
                """
            ),
            {"table": table, "column": column},
        ).scalar()
    )


def _preflight(conn) -> None:
    if _column_exists(conn, table="tbl_trans_object", column="job_txn_id"):
        print("tbl_trans_object.job_txn_id already exists.")
        return

    if not _column_exists(conn, table="tbl_trans_object", column="trans_object_id"):
        raise SystemExit("Abort: tbl_trans_object.trans_object_id not found.")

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
            f"Abort: {orphan} tbl_trans_object rows have no matching tbl_job_trans.id."
        )


def main() -> None:
    from app.config import get_settings

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    url = make_url(str(engine.url))
    print(f"Target database: {url.host}:{url.port}/{url.database} (user={url.username})")

    sql = SQL_PATH.read_text(encoding="utf-8")
    with engine.begin() as conn:
        _preflight(conn)
        if _column_exists(conn, table="tbl_trans_object", column="job_txn_id"):
            print("Migration already applied.")
            return
        conn.execute(text(sql))
        print("Migration complete: dropped trans_id, renamed trans_object_id -> job_txn_id.")

    with engine.connect() as conn:
        cols = conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'tbl_trans_object'
                ORDER BY ordinal_position
                """
            )
        ).fetchall()
        print("tbl_trans_object columns:", [row[0] for row in cols])


if __name__ == "__main__":
    main()
