"""Move TRJ confidence values from tbl_job_trans to tbl_trans_object."""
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
from app.db import get_engine


def _column_exists(conn, table_name: str, column_name: str) -> bool:
    return bool(
        conn.execute(
            text(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = :table_name
                      AND column_name = :column_name
                )
                """
            ),
            {"table_name": table_name, "column_name": column_name},
        ).scalar()
    )


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        conn.execute(
            text(
                """
                ALTER TABLE tbl_trans_object
                ADD COLUMN IF NOT EXISTS confidence_value DOUBLE PRECISION
                """
            )
        )

        parent_column_exists = _column_exists(conn, "tbl_job_trans", "confidence_values")
        updated = 0
        if parent_column_exists:
            updated = conn.execute(
                text(
                    """
                    WITH object_rows AS (
                        SELECT
                            o.id,
                            o.job_txn_id,
                            ROW_NUMBER() OVER (
                                PARTITION BY o.job_txn_id
                                ORDER BY o.ctid
                            ) AS type_ordinal
                        FROM tbl_trans_object o
                        WHERE o.confidence_value IS NULL
                    ),
                    confidence_values AS (
                        SELECT
                            t.id AS job_txn_id,
                            (matches.match)[1]::double precision AS confidence_value,
                            matches.ordinality AS confidence_ordinal,
                            COUNT(*) OVER (PARTITION BY t.id) AS confidence_count
                        FROM tbl_job_trans t
                        JOIN LATERAL regexp_matches(
                            COALESCE(t.confidence_values, ''),
                            '[-+]?(?:[0-9]*[.])?[0-9]+(?:[eE][-+]?[0-9]+)?',
                            'g'
                        ) WITH ORDINALITY AS matches(match, ordinality) ON TRUE
                    )
                    UPDATE tbl_trans_object o
                    SET confidence_value = cv.confidence_value
                    FROM object_rows obj
                    JOIN confidence_values cv
                      ON cv.job_txn_id = obj.job_txn_id
                     AND (
                        cv.confidence_ordinal = obj.type_ordinal
                        OR cv.confidence_count = 1
                     )
                    WHERE o.id = obj.id
                      AND o.confidence_value IS NULL
                    """
                )
            ).rowcount or 0

            conn.execute(
                text(
                    """
                    ALTER TABLE tbl_job_trans
                    DROP COLUMN IF EXISTS confidence_values
                    """
                )
            )

        trans_object_has_column = _column_exists(conn, "tbl_trans_object", "confidence_value")
        job_trans_has_column = _column_exists(conn, "tbl_job_trans", "confidence_values")

    print(f"tbl_trans_object.confidence_value: {trans_object_has_column}")
    print(f"backfilled confidence_value rows: {updated}")
    print(f"tbl_job_trans.confidence_values: {job_trans_has_column}")


if __name__ == "__main__":
    main()
