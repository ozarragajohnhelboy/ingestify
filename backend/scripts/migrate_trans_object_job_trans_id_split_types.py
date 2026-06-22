"""Add tbl_trans_object.job_trans_id and split multi-class object rows."""
from __future__ import annotations

import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
        conn.execute(text("ALTER TABLE tbl_trans_object ADD COLUMN IF NOT EXISTS job_trans_id UUID"))
        conn.execute(text("ALTER TABLE tbl_trans_object ADD COLUMN IF NOT EXISTS speed DOUBLE PRECISION"))
        conn.execute(text("ALTER TABLE tbl_trans_object ADD COLUMN IF NOT EXISTS vehicle_type_id UUID"))
        conn.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_trans_id
                ON tbl_trans_object (job_trans_id)
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_trans_job_id
                ON tbl_trans_object (trans_id, job_trans_id)
                """
            )
        )

        legacy_linked = conn.execute(
            text(
                """
                UPDATE tbl_trans_object o
                SET
                    job_trans_id = t.id,
                    trans_id = t.trans_id
                FROM tbl_job_trans t
                WHERE o.job_trans_id IS NULL
                  AND o.trans_id = t.id
                """
            )
        ).rowcount or 0

        current_linked = conn.execute(
            text(
                """
                UPDATE tbl_trans_object o
                SET job_trans_id = t.id
                FROM tbl_job_trans t
                WHERE o.job_trans_id IS NULL
                  AND o.trans_id = t.trans_id
                  AND o.trans_object_id = t.id
                """
            )
        ).rowcount or 0

        conn.execute(
            text(
                """
                CREATE TEMP TABLE _trans_object_type_tokens ON COMMIT DROP AS
                SELECT *
                FROM (
                    SELECT
                        o.trans_object_id,
                        NULLIF(BTRIM(matches.token[1]), '') AS type_token,
                        matches.ordinality AS type_ordinal,
                        COUNT(*) OVER (PARTITION BY o.trans_object_id) AS token_count
                    FROM tbl_trans_object o
                    CROSS JOIN LATERAL regexp_matches(
                        COALESCE(o.types, ''),
                        '([A-Za-z0-9][A-Za-z0-9_-]*)',
                        'g'
                    ) WITH ORDINALITY AS matches(token, ordinality)
                    WHERE o.job_trans_id IS NOT NULL
                ) tokens
                WHERE type_token IS NOT NULL
                """
            )
        )

        inserted_extra = conn.execute(
            text(
                """
                INSERT INTO tbl_trans_object (
                    trans_object_id,
                    trans_id,
                    job_trans_id,
                    entry_name,
                    exit_name,
                    movement,
                    types,
                    vehicle_type_id,
                    count_value,
                    speed
                )
                SELECT
                    gen_random_uuid(),
                    o.trans_id,
                    o.job_trans_id,
                    o.entry_name,
                    o.exit_name,
                    o.movement,
                    tokens.type_token,
                    o.vehicle_type_id,
                    o.count_value,
                    o.speed
                FROM tbl_trans_object o
                JOIN _trans_object_type_tokens tokens
                  ON tokens.trans_object_id = o.trans_object_id
                WHERE tokens.token_count > 1
                  AND tokens.type_ordinal > 1
                """
            )
        ).rowcount or 0

        updated_original = conn.execute(
            text(
                """
                UPDATE tbl_trans_object o
                SET types = tokens.type_token
                FROM _trans_object_type_tokens tokens
                WHERE tokens.trans_object_id = o.trans_object_id
                  AND tokens.token_count > 1
                  AND tokens.type_ordinal = 1
                  AND o.types IS DISTINCT FROM tokens.type_token
                """
            )
        ).rowcount or 0

        conn.execute(
            text(
                """
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1
                        FROM pg_constraint
                        WHERE conname = 'fk_tbl_trans_object_job_trans_id'
                    ) THEN
                        ALTER TABLE tbl_trans_object
                            ADD CONSTRAINT fk_tbl_trans_object_job_trans_id
                            FOREIGN KEY (job_trans_id)
                            REFERENCES tbl_job_trans(id)
                            ON DELETE CASCADE
                            NOT VALID;
                    END IF;
                END $$;
                """
            )
        )
        conn.execute(
            text(
                """
                DO $$
                BEGIN
                    IF EXISTS (
                        SELECT 1
                        FROM pg_constraint
                        WHERE conname = 'fk_tbl_trans_object_job_trans_id'
                          AND NOT convalidated
                    ) THEN
                        ALTER TABLE tbl_trans_object
                        VALIDATE CONSTRAINT fk_tbl_trans_object_job_trans_id;
                    END IF;
                END $$;
                """
            )
        )

    print("tbl_trans_object.job_trans_id migration complete")
    print(f"legacy links backfilled: {legacy_linked}")
    print(f"current links backfilled: {current_linked}")
    print(f"extra class rows inserted: {inserted_extra}")
    print(f"original rows normalized: {updated_original}")


if __name__ == "__main__":
    main()
