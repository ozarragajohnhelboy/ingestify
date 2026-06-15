from __future__ import annotations

import ast
import csv
import io
import json
import uuid
from typing import Any

from sqlalchemy import text

_COPY_CHUNK_SIZE = 5000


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


def trans_object_mappings_from_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    mappings: list[dict[str, Any]] = []
    for row in rows:
        tbl_job_trans_id = row.get("id") or row.get("job_trans_id") or row.get("trans_id")
        if tbl_job_trans_id is None:
            continue
        tokens = type_tokens(row.get("types")) or [None]
        for token in tokens:
            mappings.append(
                {
                    "trans_object_id": str(uuid.uuid4()),
                    "trans_id": str(tbl_job_trans_id),
                    "entry_name": row.get("entry_name"),
                    "exit_name": row.get("exit_name"),
                    "movement": row.get("movement"),
                    "types": token,
                    "count_value": row.get("count_value"),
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
        "COPY trans_object "
        "(trans_object_id, trans_id, entry_name, exit_name, movement, types, count_value) "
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
                    row["trans_object_id"],
                    row["trans_id"],
                    row.get("entry_name") or "",
                    row.get("exit_name") or "",
                    row.get("movement") or "",
                    row.get("types") or "",
                    row.get("count_value") if row.get("count_value") is not None else "",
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
            INSERT INTO trans_object (
                trans_object_id, trans_id, entry_name, exit_name, movement, types, count_value
            ) VALUES (
                CAST(:trans_object_id AS uuid),
                CAST(:trans_id AS uuid),
                :entry_name,
                :exit_name,
                :movement,
                :types,
                :count_value
            )
            """
        )
    else:
        statement = text(
            """
            INSERT INTO trans_object (
                trans_object_id, trans_id, entry_name, exit_name, movement, types, count_value
            ) VALUES (
                :trans_object_id,
                :trans_id,
                :entry_name,
                :exit_name,
                :movement,
                :types,
                :count_value
            )
            """
        )
    target.execute(statement, mappings)
    return len(mappings)
