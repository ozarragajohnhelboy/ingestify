"""Apply migrate_dim_loc.sql using app DB settings (Secret Manager or DATABASE_URL)."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine
from app.services.db_plotter import refresh_dim_loc_schema_cache

STATEMENTS = [
    "ALTER TABLE dim_loc ADD COLUMN IF NOT EXISTS payload JSONB",
    "ALTER TABLE dim_loc ADD COLUMN IF NOT EXISTS loc_index VARCHAR",
    "CREATE INDEX IF NOT EXISTS idx_dim_loc_loc_index ON dim_loc (loc_index)",
    (
        "CREATE INDEX IF NOT EXISTS idx_dim_loc_payload_location_index "
        "ON dim_loc ((payload->>'location_index'))"
    ),
    (
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_dim_loc_proj_loc_index_unique "
        "ON dim_loc (proj_id, loc_index) "
        "WHERE loc_index IS NOT NULL AND BTRIM(loc_index) <> ''"
    ),
]


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")
    with engine.begin() as conn:
        for stmt in STATEMENTS:
            conn.execute(text(stmt))
            print("OK:", stmt.split("\n")[0][:72])
    cols = refresh_dim_loc_schema_cache()
    print("payload:", "payload" in cols)
    print("loc_index:", "loc_index" in cols)


if __name__ == "__main__":
    main()
