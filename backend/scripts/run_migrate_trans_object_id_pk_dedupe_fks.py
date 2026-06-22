"""Add tbl_trans_object.id PK; job_txn_id FK only; dedupe vehicle_type FKs."""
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

SQL_PATH = Path(__file__).resolve().parent / "migrate_trans_object_id_pk_dedupe_fks.sql"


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


def _id_is_primary_key(conn) -> bool:
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
                FROM pg_constraint con
                JOIN pg_class rel ON rel.oid = con.conrelid
                JOIN pg_attribute att
                  ON att.attrelid = rel.oid
                 AND att.attnum = ANY (con.conkey)
                WHERE rel.relname = 'tbl_trans_object'
                  AND con.contype = 'p'
                  AND att.attname = 'id'
                """
            )
        ).scalar()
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

    with engine.connect() as conn:
        if not _column_exists(conn, table="tbl_trans_object", column="job_txn_id"):
            raise SystemExit(
                "Abort: tbl_trans_object.job_txn_id missing. "
                "Run run_migrate_trans_object_drop_trans_id_rename_job_txn_id.py first."
            )

    with engine.begin() as conn:
        conn.execute(text(SQL_PATH.read_text(encoding="utf-8")))
        if _id_is_primary_key(conn):
            print("Migration complete (idempotent): id PK, FKs deduped.")
        else:
            print("Migration complete: id PK, job_txn_id FK, vehicle_type FK deduped.")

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
        fks = conn.execute(
            text(
                """
                SELECT con.conname, pg_get_constraintdef(con.oid)
                FROM pg_constraint con
                JOIN pg_class rel ON rel.oid = con.conrelid
                WHERE rel.relname = 'tbl_trans_object'
                  AND con.contype = 'f'
                ORDER BY con.conname
                """
            )
        ).fetchall()
        print("foreign keys:", fks)


if __name__ == "__main__":
    main()
