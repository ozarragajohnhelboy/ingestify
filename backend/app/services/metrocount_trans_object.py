"""MetroCount tbl_trans_object write/read (id PK, job_txn_id FK -> tbl_job_trans.id)."""
from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text

from app.services.trans_object_store import format_mc_analytics_row, type_tokens

_COPY_CHUNK_SIZE = 5000

MC_JOB_TRANS_OBJECT_JOIN = (
    "LEFT JOIN tbl_trans_object o "
    "ON o.job_txn_id = t.id"
)

_MC_ANALYTICS_ROWS_SQL = f"""
SELECT
  t.interval_start,
  o.movement,
  o.entry_name,
  o.exit_name,
  o.types,
  t.lane,
  o.count_value,
  t.payload
FROM tbl_job_trans t
{MC_JOB_TRANS_OBJECT_JOIN}
WHERE t.trans_id = CAST(:trans_id AS uuid)
ORDER BY t.interval_start NULLS LAST, t.sequence_index NULLS LAST, t.id
"""


def _dialect_name(target: Any) -> str | None:
    get_bind = getattr(target, "get_bind", None)
    if callable(get_bind):
        bind = get_bind()
        return getattr(getattr(bind, "dialect", None), "name", None)
    return getattr(getattr(target, "dialect", None), "name", None)


def _raw_connection(target: Any) -> Any | None:
    connection_attr = getattr(target, "connection", None)
    if callable(connection_attr):
        try:
            connection = connection_attr()
        except TypeError:
            connection = None
    else:
        connection = connection_attr

    raw = getattr(connection, "connection", connection)
    raw = getattr(raw, "connection", raw)
    return raw if hasattr(raw, "cursor") else None


def _types_storage_value(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (list, tuple, set)):
        tokens = [str(item).strip() for item in value if str(item or "").strip()]
        if not tokens:
            return None
        if len(tokens) == 1:
            return tokens[0]
        return json.dumps(tokens)
    if isinstance(value, str):
        tokens = type_tokens(value)
        if not tokens:
            return None
        if len(tokens) == 1:
            return tokens[0]
        return json.dumps(tokens)
    return str(value)


def metrocount_trans_object_mappings(job_trans_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One tbl_trans_object row per tbl_job_trans row (MC interval/class line)."""
    mappings: list[dict[str, Any]] = []
    for row in job_trans_rows:
        job_txn_id = row.get("id")
        if job_txn_id is None:
            continue
        mappings.append(
            {
                "id": str(uuid.uuid4()),
                "job_txn_id": str(job_txn_id),
                "entry_name": row.get("entry_name"),
                "exit_name": row.get("exit_name"),
                "movement": row.get("movement"),
                "types": _types_storage_value(row.get("types")),
                "vehicle_type_id": (
                    str(row["vehicle_type_id"]) if row.get("vehicle_type_id") else None
                ),
                "count_value": row.get("count_value"),
                "speed": row.get("speed"),
            }
        )
    return mappings


def _insert_with_copy(target: Any, mappings: list[dict[str, Any]]) -> int:
    if not mappings or _dialect_name(target) != "postgresql":
        return 0
    raw_conn = _raw_connection(target)
    if raw_conn is None:
        return 0

    copy_sql = (
        "COPY tbl_trans_object "
        "(id, job_txn_id, entry_name, exit_name, movement, types, vehicle_type_id, count_value, speed) "
        "FROM STDIN WITH (FORMAT csv, NULL '', QUOTE '\"', ESCAPE '\"')"
    )

    inserted = 0
    for start in range(0, len(mappings), _COPY_CHUNK_SIZE):
        chunk = mappings[start : start + _COPY_CHUNK_SIZE]
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        for row in chunk:
            writer.writerow(
                [
                    row["id"],
                    row["job_txn_id"],
                    row.get("entry_name") or "",
                    row.get("exit_name") or "",
                    row.get("movement") or "",
                    row.get("types") or "",
                    row.get("vehicle_type_id") or "",
                    row.get("count_value") if row.get("count_value") is not None else "",
                    row.get("speed") if row.get("speed") is not None else "",
                ]
            )
        buffer.seek(0)

        cursor = raw_conn.cursor()
        try:
            if not hasattr(cursor, "copy_expert"):
                return 0
            cursor.copy_expert(copy_sql, buffer)
        finally:
            cursor.close()
        inserted += len(chunk)
    return inserted


def insert_metrocount_trans_objects(target: Any, job_trans_rows: list[dict[str, Any]]) -> int:
    mappings = metrocount_trans_object_mappings(job_trans_rows)
    if not mappings:
        return 0

    inserted = _insert_with_copy(target, mappings)
    if inserted == len(mappings):
        return inserted

    if _dialect_name(target) == "postgresql":
        statement = text(
            """
            INSERT INTO tbl_trans_object (
                id, job_txn_id, entry_name, exit_name, movement, types, vehicle_type_id, count_value, speed
            ) VALUES (
                CAST(:id AS uuid),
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
        )
    else:
        statement = text(
            """
            INSERT INTO tbl_trans_object (
                id, job_txn_id, entry_name, exit_name, movement, types, vehicle_type_id, count_value, speed
            ) VALUES (
                :id,
                :job_txn_id,
                :entry_name,
                :exit_name,
                :movement,
                :types,
                :vehicle_type_id,
                :count_value,
                :speed
            )
            """
        )
    target.execute(statement, mappings)
    return len(mappings)


def fetch_metrocount_analytics_rows(target: Any, *, trans_id: str | None) -> list[dict[str, Any]]:
    trans_id_text = str(trans_id or "").strip()
    if not trans_id_text or not hasattr(target, "execute"):
        return []
    rows = target.execute(text(_MC_ANALYTICS_ROWS_SQL), {"trans_id": trans_id_text}).fetchall()
    return [format_mc_analytics_row(row) for row in rows]
