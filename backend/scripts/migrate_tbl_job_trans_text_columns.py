"""Convert hot tbl_job_trans payload columns from JSONB to TEXT."""
from __future__ import annotations

from sqlalchemy import text

from app.db import get_engine


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        conn.execute(
            text(
                """
                ALTER TABLE tbl_job_trans
                  ALTER COLUMN types TYPE text USING types::text,
                  ALTER COLUMN confidence_values TYPE text USING confidence_values::text,
                  ALTER COLUMN payload TYPE text USING payload::text
                """
            )
        )
        print("converted tbl_job_trans.types/confidence_values/payload to text")


if __name__ == "__main__":
    main()
