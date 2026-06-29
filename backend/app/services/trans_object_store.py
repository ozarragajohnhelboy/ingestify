from __future__ import annotations

import ast
import csv
import io
import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text

from app.bt.bt_trans_object import BT_JOB_TRANS_OBJECT_JOIN

_COPY_CHUNK_SIZE = 5000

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
{BT_JOB_TRANS_OBJECT_JOIN}
WHERE t.trans_id = CAST(:trans_id AS uuid)
ORDER BY t.interval_start NULLS LAST, t.sequence_index NULLS LAST, t.job_txn_id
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


def type_tokens(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item or "").strip()]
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
        return [str(item).strip() for item in parsed if str(item or "").strip()]
    if isinstance(parsed, str):
        token = parsed.strip()
        return [token] if token else []

    return [raw]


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


def _unique_type_tokens(value: Any) -> list[str]:
    tokens: list[str] = []
    for token in type_tokens(value):
        if token not in tokens:
            tokens.append(token)
    return tokens


def _confidence_values(value: Any) -> list[float]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        raw_values = list(value)
    elif isinstance(value, str):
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
                parsed = raw
        if isinstance(parsed, (list, tuple)):
            raw_values = list(parsed)
        else:
            raw_values = [parsed]
    else:
        raw_values = [value]

    values: list[float] = []
    for raw_value in raw_values:
        if raw_value is None:
            continue
        try:
            values.append(float(raw_value))
        except (TypeError, ValueError):
            continue
    return values


def _confidence_value_for_type(row: dict[str, Any], *, index: int, split_count: int) -> float | None:
    values = _confidence_values(row.get("confidence_values"))
    if not values:
        values = _confidence_values(row.get("confidence_value"))
    if not values:
        return None
    if split_count == 1:
        return values[0]
    if index < len(values):
        return values[index]
    if len(values) == 1:
        return values[0]
    return None


def _vehicle_type_id_for_token(
    row: dict[str, Any],
    *,
    token: str | None,
    split_count: int,
) -> str | None:
    ids_by_type = row.get("vehicle_type_ids_by_type") or {}
    if token and isinstance(ids_by_type, dict):
        vehicle_type_id = ids_by_type.get(token) or ids_by_type.get(token.upper())
        if vehicle_type_id:
            return str(vehicle_type_id)
    if split_count == 1 and row.get("vehicle_type_id"):
        return str(row["vehicle_type_id"])
    return None


def trans_object_mappings_from_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Build trans_object rows: own id PK, job_txn_id -> tbl_job_trans.job_txn_id."""
    mappings: list[dict[str, Any]] = []
    for row in rows:
        row_id = row.get("id")
        if row_id is None:
            continue
        job_txn_id = str(row_id)
        type_values: list[str | None] = _unique_type_tokens(row.get("types")) or [None]
        for index, type_value in enumerate(type_values):
            mappings.append(
                {
                    "id": str(uuid.uuid4()),
                    "job_txn_id": job_txn_id,
                    "entry_name": row.get("entry_name"),
                    "exit_name": row.get("exit_name"),
                    "movement": row.get("movement"),
                    "confidence_value": _confidence_value_for_type(
                        row,
                        index=index,
                        split_count=len(type_values),
                    ),
                    "types": _types_storage_value(type_value),
                    "vehicle_type_id": _vehicle_type_id_for_token(
                        row,
                        token=type_value,
                        split_count=len(type_values),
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
        "(trans_obj_id, job_txn_id, entry_name, exit_name, movement, confidence_value, types, vehicle_type_id, count_value, speed) "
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
                    row.get("confidence_value") if row.get("confidence_value") is not None else "",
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


def analytics_rows_from_normalized(normalized_rows: list[Any]) -> list[dict[str, Any]]:
    """Build analytics row payloads from in-memory normalized ingest rows."""
    from app.metrocount.mc_records import upload_to_mc_row

    result: list[dict[str, Any]] = []
    for txn in normalized_rows or []:
        row = upload_to_mc_row(txn) if not isinstance(txn, dict) else txn
        interval_start = row.get("interval_start")
        if isinstance(interval_start, datetime):
            interval_start = interval_start.isoformat()
        types = row.get("types") or []
        if isinstance(types, str):
            types = [types]
        payload = row.get("payload")
        if not isinstance(payload, dict):
            payload = {}
        count_value = row.get("count_value")
        result.append(
            {
                "interval_start": interval_start,
                "movement": row.get("movement"),
                "entry_name": row.get("entry_name"),
                "exit_name": row.get("exit_name"),
                "types": list(types),
                "lane": row.get("lane"),
                "count_value": int(count_value) if count_value is not None else None,
                "payload": payload,
            }
        )
    return result


def format_mc_analytics_row(row: tuple[Any, ...]) -> dict[str, Any]:
    interval_start = row[0]
    types = type_tokens(row[4])
    payload = row[7]
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (TypeError, ValueError, json.JSONDecodeError):
            payload = {}
    if not isinstance(payload, dict):
        payload = {}
    return {
        "interval_start": interval_start.isoformat() if isinstance(interval_start, datetime) else interval_start,
        "movement": row[1],
        "entry_name": row[2],
        "exit_name": row[3],
        "types": types,
        "lane": row[5],
        "count_value": int(row[6]) if row[6] is not None else None,
        "payload": payload,
    }


def fetch_mc_analytics_rows(target: Any, *, trans_id: str | None) -> list[dict[str, Any]]:
    trans_id_text = str(trans_id or "").strip()
    if not trans_id_text or not hasattr(target, "execute"):
        return []
    rows = target.execute(text(_MC_ANALYTICS_ROWS_SQL), {"trans_id": trans_id_text}).fetchall()
    return [format_mc_analytics_row(row) for row in rows]


def insert_trans_object_mappings(target: Any, rows: list[dict[str, Any]]) -> int:
    mappings = trans_object_mappings_from_rows(rows)
    if not mappings:
        return 0

    inserted = _insert_with_copy(target, mappings)
    if inserted == len(mappings):
        return inserted

    if _dialect_name(target) == "postgresql":
        statement = text(
            """
            INSERT INTO tbl_trans_object (
                trans_obj_id, job_txn_id, entry_name, exit_name, movement, confidence_value, types, vehicle_type_id, count_value, speed
            ) VALUES (
                CAST(:id AS uuid),
                CAST(:job_txn_id AS uuid),
                :entry_name,
                :exit_name,
                :movement,
                :confidence_value,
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
                trans_obj_id, job_txn_id, entry_name, exit_name, movement, confidence_value, types, vehicle_type_id, count_value, speed
            ) VALUES (
                :id,
                :job_txn_id,
                :entry_name,
                :exit_name,
                :movement,
                :confidence_value,
                :types,
                :vehicle_type_id,
                :count_value,
                :speed
            )
            """
        )
    target.execute(statement, mappings)
    return len(mappings)
