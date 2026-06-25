"""Split tbl_trans_object rows so each row stores one type token.

Rows written before this migration may have values like ["FHWA3", "FHWA4"] in
tbl_trans_object.types. This keeps the original row for the first token and
inserts sibling rows for the remaining tokens, all linked to the same
tbl_job_trans row through job_txn_id. TRJ rows keep vehicle_type_id NULL; their
classification is stored in types.
"""
from __future__ import annotations

import ast
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import text

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from app.db import get_engine


def _type_tokens(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return _unique_tokens(str(item).strip() for item in value)
    if not isinstance(value, str):
        token = str(value).strip()
        return [token] if token else []

    raw = value.strip()
    if not raw:
        return []

    parsed: Any
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        try:
            parsed = ast.literal_eval(raw)
        except (SyntaxError, ValueError):
            parsed = None

    if isinstance(parsed, (list, tuple, set)):
        return _unique_tokens(str(item).strip() for item in parsed)
    if isinstance(parsed, str):
        token = parsed.strip()
        return [token] if token else []
    return [raw]


def _unique_tokens(values) -> list[str]:
    tokens: list[str] = []
    for value in values:
        if value and value not in tokens:
            tokens.append(value)
    return tokens


def _vehicle_type_ids(conn) -> dict[str, str]:
    exists = conn.execute(text("SELECT to_regclass('public.dim_vehicle_type')")).scalar()
    if exists is None:
        return {}
    rows = conn.execute(
        text(
            """
            SELECT type_code, vehicle_type_id::text
            FROM dim_vehicle_type
            WHERE is_active = true
            """
        )
    ).fetchall()
    return {str(type_code).upper(): str(vehicle_type_id) for type_code, vehicle_type_id in rows}


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    updated = 0
    inserted = 0
    scanned = 0
    trj_vehicle_type_ids_cleared = 0

    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
        vehicle_type_ids = _vehicle_type_ids(conn)
        trj_vehicle_type_ids_cleared = conn.execute(
            text(
                """
                UPDATE tbl_trans_object o
                SET vehicle_type_id = NULL
                FROM tbl_job_trans t
                JOIN dim_job_trans d ON d.trans_id = t.trans_id
                WHERE o.job_txn_id = t.job_txn_id
                  AND d.source = 'trj'
                  AND o.vehicle_type_id IS NOT NULL
                """
            )
        ).rowcount or 0
        rows = conn.execute(
            text(
                """
                SELECT
                    o.trans_obj_id::text,
                    o.job_txn_id::text,
                    o.entry_name,
                    o.exit_name,
                    o.movement,
                    o.types,
                    o.vehicle_type_id::text,
                    o.count_value,
                    o.speed,
                    d.source
                FROM tbl_trans_object o
                LEFT JOIN tbl_job_trans t ON o.job_txn_id = t.job_txn_id
                LEFT JOIN dim_job_trans d ON d.trans_id = t.trans_id
                WHERE o.types IS NOT NULL
                """
            )
        ).mappings()

        for row in rows:
            scanned += 1
            tokens = _type_tokens(row["types"])
            if len(tokens) <= 1:
                continue

            first_token = tokens[0]
            is_trj = row["source"] == "trj"
            first_vehicle_type_id = None if is_trj else vehicle_type_ids.get(first_token.upper())
            conn.execute(
                text(
                    """
                    UPDATE tbl_trans_object
                    SET types = :types,
                        vehicle_type_id = CASE
                            WHEN :clear_vehicle_type_id THEN NULL
                            WHEN :vehicle_type_id IS NULL THEN vehicle_type_id
                            ELSE CAST(:vehicle_type_id AS uuid)
                        END
                    WHERE trans_obj_id = CAST(:id AS uuid)
                    """
                ),
                {
                    "id": row["id"],
                    "types": first_token,
                    "vehicle_type_id": first_vehicle_type_id,
                    "clear_vehicle_type_id": is_trj,
                },
            )
            updated += 1

            for token in tokens[1:]:
                conn.execute(
                    text(
                        """
                        INSERT INTO tbl_trans_object (
                            trans_obj_id,
                            job_txn_id,
                            entry_name,
                            exit_name,
                            movement,
                            types,
                            vehicle_type_id,
                            count_value,
                            speed
                        ) VALUES (
                            gen_random_uuid(),
                            CAST(:job_txn_id AS uuid),
                            :entry_name,
                            :exit_name,
                            :movement,
                            :types,
                            CAST(:vehicle_type_id AS uuid),
                            :count_value,
                            :speed
                        )
                        """
                    ),
                    {
                        "job_txn_id": row["job_txn_id"],
                        "entry_name": row["entry_name"],
                        "exit_name": row["exit_name"],
                        "movement": row["movement"],
                        "types": token,
                        "vehicle_type_id": None if is_trj else vehicle_type_ids.get(token.upper()),
                        "count_value": row["count_value"],
                        "speed": row["speed"],
                    },
                )
                inserted += 1

    print(
        "tbl_trans_object multi-type split complete: "
        f"scanned={scanned}, updated={updated}, inserted={inserted}, "
        f"trj_vehicle_type_ids_cleared={trj_vehicle_type_ids_cleared}"
    )


if __name__ == "__main__":
    main()
