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

    from app.services.db_schema_migrate import (
        _ddl_with_lock_retry,
        column_exists,
        index_exists,
        schema_name,
        table_exists,
    )

    schema = schema_name()
    if not table_exists(conn, "dim_vehicle_type", schema):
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

    # ADD COLUMN IF NOT EXISTS still takes ACCESS EXCLUSIVE; skip when present
    # so migrate can finish on a busy live tbl_trans_object.
    trans_cols: tuple[tuple[str, str], ...] = (
        ("job_txn_id", "UUID"),
        ("speed", "DOUBLE PRECISION"),
        ("confidence_value", "DOUBLE PRECISION"),
        ("vehicle_type_id", "UUID"),
    )
    if table_exists(conn, "tbl_trans_object", schema):
        for column, ddl in trans_cols:
            if column_exists(conn, "tbl_trans_object", column, schema):
                print(f"[schema] tbl_trans_object: {column} already present", flush=True)
                continue
            _ddl_with_lock_retry(
                conn,
                f'ALTER TABLE "{schema}"."tbl_trans_object" '
                f"ADD COLUMN IF NOT EXISTS {column} {ddl}",
                label=f"tbl_trans_object ADD {column}",
            )
            print(f"[schema] tbl_trans_object: added {column}", flush=True)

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
        _ddl_with_lock_retry(
            conn,
            """
            ALTER TABLE tbl_trans_object
                ADD CONSTRAINT fk_tbl_trans_object_vehicle_type_id
                FOREIGN KEY (vehicle_type_id)
                REFERENCES dim_vehicle_type(vehicle_type_id)
                ON DELETE SET NULL
                NOT VALID
            """,
            label="tbl_trans_object FK vehicle_type_id",
        )

    needs_validate = conn.execute(
        text(
            """
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'fk_tbl_trans_object_vehicle_type_id'
              AND NOT convalidated
            LIMIT 1
            """
        )
    ).scalar()
    if needs_validate:
        _ddl_with_lock_retry(
            conn,
            "ALTER TABLE tbl_trans_object VALIDATE CONSTRAINT fk_tbl_trans_object_vehicle_type_id",
            label="tbl_trans_object VALIDATE FK vehicle_type_id",
        )

    has_job_txn_fk = conn.execute(
        text(
            """
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'fk_tbl_trans_object_job_txn_id'
            LIMIT 1
            """
        )
    ).scalar()
    if not has_job_txn_fk:
        _ddl_with_lock_retry(
            conn,
            """
            ALTER TABLE tbl_trans_object
                ADD CONSTRAINT fk_tbl_trans_object_job_txn_id
                FOREIGN KEY (job_txn_id)
                REFERENCES tbl_job_trans(job_txn_id)
                ON DELETE CASCADE
                NOT VALID
            """,
            label="tbl_trans_object FK job_txn_id",
        )
    indexes: tuple[tuple[str, str], ...] = (
        (
            "idx_tbl_trans_object_job_txn_id",
            'CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_txn_id '
            f'ON "{schema}"."tbl_trans_object" (job_txn_id)',
        ),
        (
            "idx_tbl_trans_object_vehicle_type_id",
            'CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_vehicle_type_id '
            f'ON "{schema}"."tbl_trans_object" (vehicle_type_id)',
        ),
    )
    for index_name, sql in indexes:
        if index_exists(conn, index_name, schema):
            print(f"[schema] tbl_trans_object: {index_name} already present", flush=True)
            continue
        _ddl_with_lock_retry(conn, sql, label=f"tbl_trans_object {index_name}")
        print(f"[schema] tbl_trans_object: created {index_name}", flush=True)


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
