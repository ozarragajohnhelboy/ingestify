"""Convert remaining hot tbl_job_trans payload columns from JSONB to TEXT."""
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
                DO $$
                BEGIN
                    IF EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public'
                          AND table_name = 'tbl_job_trans'
                          AND column_name = 'types'
                    ) THEN
                        ALTER TABLE tbl_job_trans
                            ALTER COLUMN types TYPE text USING types::text;
                    END IF;

                    IF EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public'
                          AND table_name = 'tbl_job_trans'
                          AND column_name = 'payload'
                    ) THEN
                        ALTER TABLE tbl_job_trans
                            ALTER COLUMN payload TYPE text USING payload::text;
                    END IF;
                END $$;
                """
            )
        )
        print("converted existing tbl_job_trans.types/payload columns to text")


if __name__ == "__main__":
    main()
