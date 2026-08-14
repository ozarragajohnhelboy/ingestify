"""
Seed dim_vehicle_type (ALG vehicle_type_store parity).
"""
from __future__ import annotations

import json
import logging
import uuid

from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED

logger = logging.getLogger(__name__)


def ensure_vehicle_types_seeded(conn: Connection) -> int:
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


def ensure_vehicle_types_ready(conn: Connection) -> int:
    """Insert missing seed rows when dim_vehicle_type already exists (no DDL)."""
    reg = conn.execute(text("SELECT to_regclass('public.dim_vehicle_type')")).fetchone()
    if reg is None or reg[0] is None:
        return 0
    count = conn.execute(text("SELECT COUNT(*) FROM dim_vehicle_type")).fetchone()
    if count and int(count[0]) == 0:
        return ensure_vehicle_types_seeded(conn)
    return 0
