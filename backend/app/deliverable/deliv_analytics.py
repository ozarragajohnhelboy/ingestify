"""Deliverable analytics rows for Data Analytics Explorer."""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import text as sa_text

from app.services.location_index import sql_location_index_equals

_DELIV_ROWS_SQL = f"""
SELECT
  j.interval_start,
  j.payload AS interval_payload,
  o.movement,
  o.entry_name,
  o.exit_name,
  o.count_value,
  o.speed,
  vt.type_code,
  COALESCE(l.loc_index, '') AS loc_index
FROM tbl_deliv_job_trans j
JOIN dim_job_trans d ON d.trans_id = j.trans_id
LEFT JOIN dim_loc l ON l.loc_id = j.loc_id
JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
LEFT JOIN dim_vehicle_type vt ON vt.vehicle_type_id = o.vehicle_type_id
WHERE j.trans_id = CAST(:trans_id AS uuid)
  AND (
    CAST(:loc_id AS text) IS NULL
    OR CAST(:loc_id AS text) = ''
    OR j.loc_id = CAST(:loc_id AS uuid)
    OR {sql_location_index_equals("l.loc_index")}
  )
ORDER BY j.interval_start NULLS LAST, o.movement NULLS LAST, o.trans_obj_id
"""


def _sql_text(statement: str):
    """Static SQL with bound params only — never interpolate untrusted input."""
    # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text
    return sa_text(statement)  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.


def _worksheet_from_payload(raw: Any) -> str:
    if not raw:
        return ""
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError, json.JSONDecodeError):
        return ""
    if not isinstance(data, dict):
        return ""
    return str(data.get("worksheet") or "").strip()


def fetch_deliverable_analytics_rows(
    conn: Any,
    *,
    trans_id: str,
    loc_id: str | None = None,
    loc_index: str | None = None,
) -> list[dict[str, Any]]:
    rows = conn.execute(
        _sql_text(_DELIV_ROWS_SQL),
        {"trans_id": trans_id, "loc_id": loc_id or None, "loc_index": loc_index or ""},
    ).mappings().all()
    out: list[dict[str, Any]] = []
    for row in rows:
        interval = row.get("interval_start")
        type_code = row.get("type_code")
        out.append(
            {
                "interval_start": interval.isoformat() if hasattr(interval, "isoformat") else interval,
                "worksheet": _worksheet_from_payload(row.get("interval_payload")),
                "movement": row.get("movement"),
                "entry_name": row.get("entry_name"),
                "exit_name": row.get("exit_name"),
                "count_value": row.get("count_value"),
                "speed": row.get("speed"),
                "type_code": type_code,
                "types": [str(type_code)] if type_code else [],
                "loc_index": str(row.get("loc_index") or "").strip() or None,
            }
        )
    return out


def worksheets_for_rows(rows: list[dict[str, Any]], *, fallback: list[str] | None = None) -> list[str]:
    """Prefer workbook sheet order from payload; always include sheets that have facts."""
    from_rows: list[str] = []
    for row in rows:
        ws = str(row.get("worksheet") or "").strip()
        if ws and ws not in from_rows:
            from_rows.append(ws)
    fallback_list = [str(name).strip() for name in (fallback or []) if str(name).strip()]
    if fallback_list:
        return list(dict.fromkeys([*fallback_list, *[ws for ws in from_rows if ws not in fallback_list]]))
    return from_rows


def row_kind(rows: list[dict[str, Any]]) -> str:
    return "class" if any(str(r.get("type_code") or "").strip() for r in rows) else "volume"
