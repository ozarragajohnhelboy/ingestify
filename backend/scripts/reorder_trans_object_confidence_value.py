"""Rebuild tbl_trans_object so confidence_value appears before types."""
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


def _column_order(conn) -> list[str]:
    return list(
        conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'tbl_trans_object'
                ORDER BY ordinal_position
                """
            )
        ).scalars()
    )


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    desired_order = [
        "id",
        "job_txn_id",
        "entry_name",
        "exit_name",
        "movement",
        "confidence_value",
        "types",
        "vehicle_type_id",
        "count_value",
        "speed",
    ]

    with engine.begin() as conn:
        before = _column_order(conn)
        if before == desired_order:
            print("tbl_trans_object column order already correct.")
            return

        row_count = conn.execute(text("SELECT COUNT(*) FROM tbl_trans_object")).scalar()
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
        conn.execute(text("LOCK TABLE tbl_trans_object IN ACCESS EXCLUSIVE MODE"))
        conn.execute(text("DROP TABLE IF EXISTS tbl_trans_object__reordered"))
        conn.execute(
            text(
                """
                CREATE TABLE tbl_trans_object__reordered (
                    id UUID NOT NULL DEFAULT gen_random_uuid(),
                    job_txn_id UUID NOT NULL,
                    entry_name VARCHAR,
                    exit_name VARCHAR,
                    movement VARCHAR,
                    confidence_value DOUBLE PRECISION,
                    types TEXT,
                    vehicle_type_id UUID,
                    count_value INTEGER,
                    speed DOUBLE PRECISION
                )
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO tbl_trans_object__reordered (
                    id,
                    job_txn_id,
                    entry_name,
                    exit_name,
                    movement,
                    confidence_value,
                    types,
                    vehicle_type_id,
                    count_value,
                    speed
                )
                SELECT
                    id,
                    job_txn_id,
                    entry_name,
                    exit_name,
                    movement,
                    confidence_value,
                    types,
                    vehicle_type_id,
                    count_value,
                    speed
                FROM tbl_trans_object
                """
            )
        )

        conn.execute(text("ALTER TABLE tbl_trans_object RENAME TO tbl_trans_object__old"))
        conn.execute(text("ALTER TABLE tbl_trans_object__reordered RENAME TO tbl_trans_object"))
        conn.execute(text("DROP TABLE tbl_trans_object__old"))

        conn.execute(
            text(
                """
                ALTER TABLE tbl_trans_object
                    ADD CONSTRAINT tbl_trans_object_pkey PRIMARY KEY (id)
                """
            )
        )
        conn.execute(
            text(
                """
                ALTER TABLE tbl_trans_object
                    ADD CONSTRAINT fk_tbl_trans_object_job_txn_id
                    FOREIGN KEY (job_txn_id)
                    REFERENCES tbl_job_trans (id)
                    ON DELETE CASCADE
                """
            )
        )
        conn.execute(
            text(
                """
                ALTER TABLE tbl_trans_object
                    ADD CONSTRAINT fk_tbl_trans_object_vehicle_type_id
                    FOREIGN KEY (vehicle_type_id)
                    REFERENCES dim_vehicle_type (vehicle_type_id)
                    ON DELETE SET NULL
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE INDEX idx_tbl_trans_object_job_txn_id
                    ON tbl_trans_object (job_txn_id)
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE INDEX idx_tbl_trans_object_movement
                    ON tbl_trans_object (movement)
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE INDEX idx_tbl_trans_object_vehicle_type_id
                    ON tbl_trans_object (vehicle_type_id)
                """
            )
        )
        after = _column_order(conn)

    print(f"tbl_trans_object rows preserved: {row_count}")
    print("before:", before)
    print("after :", after)


if __name__ == "__main__":
    main()
