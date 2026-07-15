"""Rename generic ID columns and promote dim_job_trans.trans_id to primary key.

Prefer the full migration runner::

    python backend/scripts/migrate.py

This script remains for one-off PK renames only.
"""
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

from app.config import get_settings
from app.db import get_engine
from app.services.db_schema_migrate import (
    promote_dim_job_trans_key,
    rename_legacy_trans_object_columns,
    rename_primary_key_columns,
    schema_name,
)


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured. Set DATABASE_URL or DB_SECRET_NAME.")

    url = make_url(str(engine.url))
    schema = schema_name()
    print(f"Target database: {url.host}:{url.port}/{url.database} (user={url.username}, schema={schema})")

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        conn.execute(text("SET LOCAL lock_timeout = '5s'"))
        conn.execute(text("SET LOCAL statement_timeout = '60s'"))
        for line in rename_primary_key_columns(conn, schema=schema):
            print(line)
        for line in rename_legacy_trans_object_columns(conn, schema=schema):
            print(line)
        for line in promote_dim_job_trans_key(conn, schema=schema):
            print(line)

    print("Done. For a full schema upgrade run: python backend/scripts/migrate.py")


if __name__ == "__main__":
    main()
