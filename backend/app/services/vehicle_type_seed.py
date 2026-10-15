"""
Seed dim_vehicle_type (ALG vehicle_type_store parity).
"""
from __future__ import annotations

import logging
import uuid

from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.db import json_dumps_db
from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED

logger = logging.getLogger(__name__)


def ensure_vehicle_types_seeded(conn: Connection) -> int:
    inserted = 0
    for row in VEHICLE_TYPE_SEED:
        result = conn.execute(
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
                ON CONFLICT (type_code) DO NOTHING
            """),
            {
                "id": str(uuid.uuid4()),
                "type_code": row["type_code"],
                "display_name": row["display_name"],
                "source_system": row["source_system"],
                "category": row.get("category"),
                "fhwa_number": row.get("fhwa_number"),
                "manual_count_folder": row.get("manual_count_folder"),
                "legacy_codes": json_dumps_db(row.get("legacy_codes")),
                "sort_order": row.get("sort_order", 0),
            },
        )
        if getattr(result, "rowcount", 0):
            inserted += 1
        elif row.get("manual_count_folder"):
            conn.execute(
                text(
                    "UPDATE dim_vehicle_type SET manual_count_folder = :folder"
                    " WHERE type_code = :code AND manual_count_folder IS NULL"
                ),
                {"folder": row["manual_count_folder"], "code": row["type_code"]},
            )
    if inserted:
        logger.info("Seeded %d dim_vehicle_type row(s)", inserted)
    return inserted


def _seed_type_codes_missing(conn: Connection) -> bool:
    """True when any VEHICLE_TYPE_SEED type_code is absent.

    A non-empty dim_vehicle_type can still be missing later seed rows
    (FHWA14 / FHWA15). Those rows have to be inserted or NYS Class 14 and
    Class 15 counts stay on a NULL vehicle_type_id.
    """
    expected = [str(row["type_code"]) for row in VEHICLE_TYPE_SEED]
    if not expected:
        return False
    found = conn.execute(
        text(
            """
            SELECT COUNT(*)
            FROM dim_vehicle_type
            WHERE type_code = ANY(:codes)
            """
        ),
        {"codes": expected},
    ).fetchone()
    present = int(found[0]) if found and found[0] is not None else 0
    return present < len(expected)


def ensure_vehicle_types_ready(conn: Connection) -> int:
    """Insert missing seed rows when dim_vehicle_type already exists (no DDL)."""
    reg = conn.execute(text("SELECT to_regclass('public.dim_vehicle_type')")).fetchone()
    if reg is None or reg[0] is None:
        return 0
    if _seed_type_codes_missing(conn):
        return ensure_vehicle_types_seeded(conn)
    return 0
