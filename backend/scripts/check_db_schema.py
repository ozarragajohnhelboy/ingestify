"""Show which Postgres host the app/scripts use and key renamed table columns."""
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
from app.services.db_schema_migrate import schema_name

get_settings.cache_clear()
get_engine.cache_clear()
settings = get_settings()
engine = get_engine()
db_schema = schema_name()
if engine is None:
    raise SystemExit(
        "No database connection. Set DATABASE_URL or DB_SECRET_NAME in .env "
        "(and GCS_KEY_FILE_HOST_PATH for Secret Manager)."
    )

url = make_url(str(engine.url))
if os.environ.get("DATABASE_URL", "").strip():
    source = "DATABASE_URL in environment (overrides DB_SECRET_NAME)"
elif (settings.database_url or "").strip():
    source = "DATABASE_URL from .env"
elif (settings.db_secret_name or "").strip():
    source = f"DB_SECRET_NAME ({settings.db_secret_name})"
else:
    source = "unknown"

print("=== Database target for backend/scripts ===")
print(f"host:     {url.host}")
print(f"port:     {url.port}")
print(f"database: {url.database}")
print(f"user:     {url.username}")
print(f"schema:   {db_schema}")
print(f"source:   {source}")
print()

with engine.connect() as conn:
    conn.execute(text(f'SET search_path TO "{db_schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    exists = conn.execute(
        text("SELECT to_regclass(:name) IS NOT NULL"),
        {"name": f"{db_schema}.tbl_trans_object"},
    ).scalar()
    if not exists:
        print("tbl_trans_object: MISSING (run: python backend/scripts/migrate.py)")
        raise SystemExit(1)

    cols = conn.execute(
        text(
            """
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = :schema AND table_name = 'tbl_trans_object'
            ORDER BY ordinal_position
            """
        ),
        {"schema": db_schema},
    ).fetchall()
    col_names = [c[0] for c in cols]
    print("tbl_trans_object columns:", col_names)

    expected = {"trans_obj_id", "job_txn_id", "entry_name", "exit_name", "movement", "types", "count_value", "speed", "vehicle_type_id"}
    legacy = {"trans_object_id", "trans_id"} & set(col_names)
    if legacy:
        print()
        print("LEGACY SCHEMA — run prior migrations first.")
        print(f"  still has: {sorted(legacy)}")
        raise SystemExit(2)

    if "trans_obj_id" not in col_names:
        print()
        print("MISSING trans_obj_id column — run:")
        print("  python backend/scripts/migrate.py")
        raise SystemExit(2)

    missing = expected - set(col_names)
    if missing:
        print()
        print("PARTIAL SCHEMA — missing:", sorted(missing))
        raise SystemExit(2)

    print()
    print("OK — trans_obj_id PK, job_txn_id FK, no legacy trans_id/trans_object_id.")
    print("If your SQL client still shows old columns, it is connected to a different host/database.")
