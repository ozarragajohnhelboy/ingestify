"""Rename generic ID columns and promote dim_job_trans.trans_id to primary key."""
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
from sqlalchemy.engine import Connection, make_url

from app.config import get_settings
from app.db import get_engine

RENAMES = (
    ("tbl_trans_object", "id", "trans_obj_id"),
    ("tbl_proj_details", "id", "proj_dtls_id"),
    ("tbl_job_trans", "id", "job_txn_id"),
    ("cfg_template_asset", "id", "temp_asset_id"),
)


def _table_exists(conn: Connection, table: str) -> bool:
    return bool(conn.execute(text("SELECT to_regclass(:name)"), {"name": f"public.{table}"}).scalar())


def _column_exists(conn: Connection, table: str, column: str) -> bool:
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


def _primary_key_columns(conn: Connection, table: str) -> list[str]:
    rows = conn.execute(
        text(
            """
            SELECT a.attname
            FROM pg_index i
            JOIN pg_attribute a
              ON a.attrelid = i.indrelid
             AND a.attnum = ANY(i.indkey)
            WHERE i.indrelid = CAST(:table_name AS regclass)
              AND i.indisprimary
            ORDER BY array_position(i.indkey, a.attnum)
            """
        ),
        {"table_name": f"public.{table}"},
    ).fetchall()
    return [str(row[0]) for row in rows]


def _rename_column(conn: Connection, table: str, old: str, new: str) -> str:
    if not _table_exists(conn, table):
        return f"{table}: missing table, skipped"
    has_old = _column_exists(conn, table, old)
    has_new = _column_exists(conn, table, new)
    if has_new and not has_old:
        return f"{table}: already has {new}"
    if not has_old:
        return f"{table}: {old} not found, skipped"
    if has_new:
        raise RuntimeError(f"{table}: both {old} and {new} exist; resolve manually before renaming")
    conn.execute(text(f'ALTER TABLE "{table}" RENAME COLUMN "{old}" TO "{new}"'))
    return f"{table}: renamed {old} -> {new}"


def _promote_dim_job_trans_key(conn: Connection) -> list[str]:
    table = "dim_job_trans"
    if not _table_exists(conn, table):
        return [f"{table}: missing table, skipped"]

    changes: list[str] = []
    pk_cols = _primary_key_columns(conn, table)
    if pk_cols and pk_cols != ["trans_id"]:
        conn.execute(text("ALTER TABLE dim_job_trans DROP CONSTRAINT dim_job_trans_pkey"))
        changes.append(f"{table}: dropped old primary key on {', '.join(pk_cols)}")
        pk_cols = []

    conn.execute(text("ALTER TABLE dim_job_trans ALTER COLUMN trans_id SET NOT NULL"))
    if not pk_cols:
        conn.execute(text("ALTER TABLE dim_job_trans ADD CONSTRAINT dim_job_trans_pkey PRIMARY KEY (trans_id)"))
        changes.append(f"{table}: added primary key on trans_id")
    else:
        changes.append(f"{table}: trans_id is already primary key")

    if _column_exists(conn, table, "id"):
        conn.execute(text("ALTER TABLE dim_job_trans DROP COLUMN id"))
        changes.append(f"{table}: dropped id column")
    else:
        changes.append(f"{table}: id column already absent")

    return changes


def _print_columns(conn: Connection) -> None:
    for table in (
        "tbl_trans_object",
        "tbl_proj_details",
        "tbl_job_trans",
        "dim_job_trans",
        "cfg_template_asset",
    ):
        if not _table_exists(conn, table):
            print(f"{table}: MISSING")
            continue
        cols = conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = :table
                ORDER BY ordinal_position
                """
            ),
            {"table": table},
        ).fetchall()
        pk_cols = _primary_key_columns(conn, table)
        print(f"{table}: columns={[row[0] for row in cols]} pk={pk_cols}")


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured. Set DATABASE_URL or DB_SECRET_NAME.")

    url = make_url(str(engine.url))
    print(f"Target database: {url.host}:{url.port}/{url.database} (user={url.username})")

    with engine.begin() as conn:
        conn.execute(text("SET LOCAL lock_timeout = '5s'"))
        conn.execute(text("SET LOCAL statement_timeout = '60s'"))
        for table, old, new in RENAMES:
            print(_rename_column(conn, table, old, new))
        for line in _promote_dim_job_trans_key(conn):
            print(line)

    with engine.connect() as conn:
        _print_columns(conn)


if __name__ == "__main__":
    main()
