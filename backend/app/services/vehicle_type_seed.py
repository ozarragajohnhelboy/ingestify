"""
Seed dim_vehicle_type (ALG vehicle_type_store parity).
"""
from __future__ import annotations

import json
import logging
import uuid
from typing import Any

from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED

logger = logging.getLogger(__name__)


def ensure_vehicle_type_schema(conn: Any) -> None:
    from sqlalchemy import text

    conn.execute(
        text("""
            CREATE TABLE IF NOT EXISTS dim_vehicle_type (
                vehicle_type_id UUID PRIMARY KEY,
                type_code VARCHAR(32) NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                source_system VARCHAR(16) NOT NULL,
                category VARCHAR(32),
                fhwa_number INTEGER,
                manual_count_folder VARCHAR(32),
                legacy_codes JSONB,
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_active BOOLEAN NOT NULL DEFAULT true,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """)
    )
    conn.execute(
        text(
            """
            ALTER TABLE tbl_trans_object
            ADD COLUMN IF NOT EXISTS job_txn_id UUID
            """
        )
    )
    conn.execute(
        text(
            """
            ALTER TABLE tbl_trans_object
            ADD COLUMN IF NOT EXISTS speed DOUBLE PRECISION
            """
        )
    )
    conn.execute(
        text(
            """
            ALTER TABLE tbl_trans_object
            ADD COLUMN IF NOT EXISTS confidence_value DOUBLE PRECISION
            """
        )
    )
    conn.execute(
        text(
            """
            ALTER TABLE tbl_trans_object
            ADD COLUMN IF NOT EXISTS vehicle_type_id UUID
            """
        )
    )
    has_vehicle_type_fk = conn.execute(
        text(
            """
            SELECT 1
            FROM pg_constraint con
            JOIN pg_class rel ON rel.oid = con.conrelid
            JOIN pg_attribute att
              ON att.attrelid = rel.oid
             AND att.attnum = ANY (con.conkey)
            WHERE rel.relname = 'tbl_trans_object'
              AND con.contype = 'f'
              AND att.attname = 'vehicle_type_id'
            LIMIT 1
            """
        )
    ).scalar()
    if not has_vehicle_type_fk:
        conn.execute(
            text(
                """
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1
                        FROM pg_constraint
                        WHERE conname = 'fk_tbl_trans_object_vehicle_type_id'
                    ) THEN
                        ALTER TABLE tbl_trans_object
                            ADD CONSTRAINT fk_tbl_trans_object_vehicle_type_id
                            FOREIGN KEY (vehicle_type_id)
                            REFERENCES dim_vehicle_type(vehicle_type_id)
                            ON DELETE SET NULL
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
                    WHERE conname = 'fk_tbl_trans_object_vehicle_type_id'
                      AND NOT convalidated
                ) THEN
                    ALTER TABLE tbl_trans_object
                        VALIDATE CONSTRAINT fk_tbl_trans_object_vehicle_type_id;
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
                IF NOT EXISTS (
                    SELECT 1
                    FROM pg_constraint
                    WHERE conname = 'fk_tbl_trans_object_job_txn_id'
                ) THEN
                    ALTER TABLE tbl_trans_object
                        ADD CONSTRAINT fk_tbl_trans_object_job_txn_id
                        FOREIGN KEY (job_txn_id)
                        REFERENCES tbl_job_trans(job_txn_id)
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
            CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_txn_id
            ON tbl_trans_object (job_txn_id)
            """
        )
    )
    conn.execute(
        text(
            """
            CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_vehicle_type_id
            ON tbl_trans_object (vehicle_type_id)
            """
        )
    )


def ensure_vehicle_types_seeded(conn: Any) -> int:
    from sqlalchemy import text

    ensure_vehicle_type_schema(conn)
    inserted = 0
    for row in VEHICLE_TYPE_SEED:
        exists = conn.execute(
            text("SELECT manual_count_folder FROM dim_vehicle_type WHERE type_code = :code LIMIT 1"),
            {"code": row["type_code"]},
        ).fetchone()
        if exists:
            if row.get("manual_count_folder") and exists[0] is None:
                conn.execute(
                    text(
                        "UPDATE dim_vehicle_type SET manual_count_folder = :folder"
                        " WHERE type_code = :code"
                    ),
                    {"folder": row["manual_count_folder"], "code": row["type_code"]},
                )
            continue
        conn.execute(
            text("""
                INSERT INTO dim_vehicle_type (
                    vehicle_type_id, type_code, display_name, source_system,
                    category, fhwa_number, manual_count_folder, legacy_codes,
                    sort_order, is_active
                ) VALUES (
                    CAST(:id AS uuid), :type_code, :display_name, :source_system,
                    :category, :fhwa_number, :manual_count_folder,
                    CAST(:legacy_codes AS jsonb),
                    :sort_order, true
                )
            """),
            {
                "id": str(uuid.uuid4()),
                "type_code": row["type_code"],
                "display_name": row["display_name"],
                "source_system": row["source_system"],
                "category": row.get("category"),
                "fhwa_number": row.get("fhwa_number"),
                "manual_count_folder": row.get("manual_count_folder"),
                "legacy_codes": json.dumps(row.get("legacy_codes")),
                "sort_order": row.get("sort_order", 0),
            },
        )
        inserted += 1
    if inserted:
        logger.info("Seeded %d dim_vehicle_type row(s)", inserted)
    return inserted


def ensure_vehicle_types_ready(conn: Any) -> int:
    from sqlalchemy import text

    reg = conn.execute(text("SELECT to_regclass('public.dim_vehicle_type')")).fetchone()
    if reg is None or reg[0] is None:
        return ensure_vehicle_types_seeded(conn)
    count = conn.execute(text("SELECT COUNT(*) FROM dim_vehicle_type")).fetchone()
    if count and int(count[0]) == 0:
        return ensure_vehicle_types_seeded(conn)
    return 0
