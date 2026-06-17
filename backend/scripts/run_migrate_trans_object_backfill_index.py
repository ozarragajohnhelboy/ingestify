"""Create partial index to speed up trans_object backfill on large tbl_job_trans."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine

INDEX_NAME = "idx_tbl_job_trans_backfill_pending"


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    exists = False
    with engine.connect() as conn:
        exists = conn.execute(
            text("SELECT to_regclass(:name) IS NOT NULL"),
            {"name": f"public.{INDEX_NAME}"},
        ).scalar()

    if exists:
        print(f"Index already exists: {INDEX_NAME}")
        return

    print(f"Creating index CONCURRENTLY: {INDEX_NAME} (may take several minutes)...")
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(
            text(
                f"""
                CREATE INDEX CONCURRENTLY {INDEX_NAME}
                ON tbl_job_trans (id)
                WHERE trans_object_id IS NULL
                """
            )
        )
    print("Done:", INDEX_NAME)


if __name__ == "__main__":
    main()
