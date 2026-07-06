"""
Apply bt-upload-app PostgreSQL schema (create missing tables, rename legacy columns, seed refs).

  python backend/scripts/migrate.py           # in-place upgrade (safe for local / UAT)
  python backend/scripts/migrate.py --reset   # drop app tables first (destructive dev rebuild)

Docker / deploy:
  docker compose --profile migrate run --rm migrate
  docker compose --profile migrate run --rm migrate -- --reset
"""
from __future__ import annotations

import argparse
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

from sqlalchemy.engine import make_url

from app.config import get_settings
from app.db import get_engine
from app.services.db_schema_migrate import (
    apply_schema_migrations,
    deliverables_schema_name,
    schema_name,
    wait_for_db,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="Apply bt-upload-app DB schema migrations.")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Drop app tables then recreate (destructive). Default: in-place upgrade only.",
    )
    args = parser.parse_args()
    reset = args.reset or os.environ.get("MIGRATE_RESET", "").strip().lower() in ("1", "true", "yes")

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured. Set DATABASE_URL or DB_SECRET_NAME in .env.")

    url = make_url(str(engine.url))
    print(
        f"[schema] Target: {url.host}:{url.port}/{url.database} "
        f"(user={url.username}, schema={schema_name()}, deliverables_schema={deliverables_schema_name()})",
        flush=True,
    )

    print("[schema] Waiting for DB...", flush=True)
    wait_for_db(engine)
    apply_schema_migrations(engine, reset=reset)


if __name__ == "__main__":
    main()
