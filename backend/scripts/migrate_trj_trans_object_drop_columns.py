"""Move TRJ object fields to trans_object, then drop them from tbl_job_trans."""

from __future__ import annotations

from sqlalchemy import text

from app.db import get_engine


MOVED_COLUMNS = ("entry_name", "exit_name", "types", "movement", "count_value")


def _column_names(conn) -> set[str]:
    return set(
        conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'tbl_job_trans'
                """
            )
        ).scalars()
    )


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")

    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE EXTENSION IF NOT EXISTS pgcrypto")
        conn.exec_driver_sql(
            """
            CREATE TABLE IF NOT EXISTS tbl_trans_object (
                trans_object_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                trans_id uuid NOT NULL,
                job_trans_id uuid,
                entry_name varchar,
                exit_name varchar,
                movement varchar,
                types text,
                count_value integer
            )
            """
        )
        conn.exec_driver_sql(
            """
            ALTER TABLE tbl_trans_object
            ADD COLUMN IF NOT EXISTS job_trans_id uuid
            """
        )
        conn.exec_driver_sql(
            """
            ALTER TABLE tbl_trans_object
            ALTER COLUMN trans_object_id SET DEFAULT gen_random_uuid()
            """
        )
        conn.exec_driver_sql(
            """
            ALTER TABLE tbl_trans_object
            DROP CONSTRAINT IF EXISTS trans_object_trans_id_fkey
            """
        )
        conn.exec_driver_sql(
            """
            CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_trans_id
            ON tbl_trans_object (trans_id)
            """
        )
        conn.exec_driver_sql(
            """
            CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_trans_id
            ON tbl_trans_object (job_trans_id)
            """
        )
        conn.exec_driver_sql(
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

        existing_columns = _column_names(conn)
        missing_columns = [column for column in MOVED_COLUMNS if column not in existing_columns]
        if missing_columns:
            print(
                "tbl_job_trans already missing moved columns; skipped backfill/drop. "
                f"Missing: {', '.join(missing_columns)}"
            )
            return

        trj_row_count = conn.exec_driver_sql(
            """
            SELECT COUNT(*)
            FROM tbl_job_trans t
            JOIN dim_job_trans d ON d.trans_id = t.trans_id
            WHERE d.trans_type = 'source_file'
              AND d.source = 'trj'
            """
        ).scalar_one()

        conn.exec_driver_sql(
            """
            DELETE FROM tbl_trans_object o
            USING tbl_job_trans t
            JOIN dim_job_trans d ON d.trans_id = t.trans_id
            WHERE (o.job_trans_id = t.id OR o.trans_id = t.id)
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
            """
        )
        conn.exec_driver_sql(
            """
            DELETE FROM tbl_trans_object o
            USING dim_job_trans d
            WHERE o.trans_id = d.trans_id
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
            """
        )

        inserted = conn.exec_driver_sql(
            """
            INSERT INTO tbl_trans_object (
                trans_object_id,
                trans_id,
                job_trans_id,
                entry_name,
                exit_name,
                movement,
                types,
                count_value
            )
            SELECT
                CASE
                    WHEN COALESCE(type_values.type_ordinal, 1) = 1 THEN t.id
                    ELSE gen_random_uuid()
                END,
                t.trans_id,
                t.id,
                t.entry_name,
                t.exit_name,
                t.movement,
                type_values.type_token,
                t.count_value
            FROM tbl_job_trans t
            JOIN dim_job_trans d ON d.trans_id = t.trans_id
            LEFT JOIN LATERAL (
                SELECT
                    NULLIF(BTRIM(matches.token[1]), '') AS type_token,
                    matches.ordinality AS type_ordinal
                FROM regexp_matches(
                    COALESCE(t.types, ''),
                    '([A-Za-z0-9][A-Za-z0-9_-]*)',
                    'g'
                ) WITH ORDINALITY AS matches(token, ordinality)
            ) type_values ON TRUE
            WHERE d.trans_type = 'source_file'
              AND d.source = 'trj'
            """
        ).rowcount

        conn.exec_driver_sql("DROP INDEX IF EXISTS idx_tbl_job_trans_movement")
        conn.exec_driver_sql(
            """
            ALTER TABLE tbl_job_trans
                DROP COLUMN IF EXISTS entry_name,
                DROP COLUMN IF EXISTS exit_name,
                DROP COLUMN IF EXISTS types,
                DROP COLUMN IF EXISTS movement,
                DROP COLUMN IF EXISTS count_value
            """
        )

    print(
        "TRJ trans_object migration complete: "
        f"source_tbl_rows={trj_row_count}, trans_object_rows_inserted={inserted}"
    )


if __name__ == "__main__":
    main()
