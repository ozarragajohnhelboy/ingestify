"""Drop and recreate all SQLAlchemy tables, then seed reference data."""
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

from app.config import get_settings
from app.db import Base, get_engine
from app.models import generator as _models  # noqa: F401
from app.services.vehicle_type_seed import ensure_vehicle_types_seeded


def _drop_all_postgres(conn) -> None:
    conn.execute(
        text(
            """
            DO $$ DECLARE r RECORD;
            BEGIN
                FOR r IN (
                    SELECT tablename
                    FROM pg_tables
                    WHERE schemaname = 'public'
                ) LOOP
                    EXECUTE format(
                        'DROP TABLE IF EXISTS public.%I CASCADE',
                        r.tablename
                    );
                END LOOP;
            END $$;
            """
        )
    )


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit(
            "DATABASE_URL not configured. Set DATABASE_URL or DB_SECRET_NAME in the repo .env."
        )

    from sqlalchemy.engine import make_url

    url = make_url(str(engine.url))
    print(f"Target database: {url.host}:{url.port}/{url.database} (user={url.username})")

    with engine.begin() as conn:
        if engine.dialect.name == "postgresql":
            _drop_all_postgres(conn)
        else:
            Base.metadata.drop_all(bind=conn)

    Base.metadata.create_all(bind=engine)

    with engine.begin() as conn:
        seeded = ensure_vehicle_types_seeded(conn)

    print(f"Dropped and recreated {len(Base.metadata.tables)} tables.")
    print(f"Seeded {seeded} dim_vehicle_type row(s).")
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
