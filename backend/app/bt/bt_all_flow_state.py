"""Persist All Flow layout (pins, arrows, renames, slot overrides) without schema migration.

Source of truth: one ``tbl_proj_details`` row per project with ``detail_type = 'all_flow'``.
Pin moves also merge ``lat``/``lng`` into ``dim_loc.payload`` so project-locations stays in sync.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import text

from app.db import json_dumps_db

ALL_FLOW_DETAIL_TYPE = "all_flow"
ALL_FLOW_STATE_VERSION = 1


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _as_dict(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def load_all_flow_state(conn: Any, *, proj_id: str) -> dict[str, Any] | None:
    """Return parsed All Flow snapshot for ``proj_id``, or None if missing."""
    row = conn.execute(
        text(
            """
            SELECT detail_desc
            FROM tbl_proj_details
            WHERE proj_id = CAST(:pid AS uuid)
              AND detail_type = :dtype
            ORDER BY COALESCE(modified_at, created_at) DESC NULLS LAST
            LIMIT 1
            """
        ),
        {"pid": proj_id, "dtype": ALL_FLOW_DETAIL_TYPE},
    ).fetchone()
    if not row:
        return None
    state = _as_dict(row[0])
    return state or None


def upsert_all_flow_state(
    conn: Any,
    *,
    proj_id: str,
    state: dict[str, Any],
    modified_by: str | None = None,
) -> dict[str, Any]:
    """Insert or replace the project's All Flow snapshot. Returns the stored document."""
    payload = dict(state or {})
    payload["version"] = int(payload.get("version") or ALL_FLOW_STATE_VERSION)
    payload["updated_at"] = _now_iso()
    if modified_by:
        payload["updated_by"] = str(modified_by)
    desc = json_dumps_db(payload)

    row = conn.execute(
        text(
            """
            SELECT proj_dtls_id::text
            FROM tbl_proj_details
            WHERE proj_id = CAST(:pid AS uuid)
              AND detail_type = :dtype
            LIMIT 1
            """
        ),
        {"pid": proj_id, "dtype": ALL_FLOW_DETAIL_TYPE},
    ).fetchone()

    if row:
        conn.execute(
            text(
                """
                UPDATE tbl_proj_details
                SET detail_desc = :desc,
                    modified_by = :modified_by,
                    modified_at = NOW()
                WHERE proj_id = CAST(:pid AS uuid)
                  AND detail_type = :dtype
                """
            ),
            {
                "pid": proj_id,
                "dtype": ALL_FLOW_DETAIL_TYPE,
                "desc": desc,
                "modified_by": modified_by,
            },
        )
    else:
        conn.execute(
            text(
                """
                INSERT INTO tbl_proj_details (
                  proj_dtls_id, proj_id, detail_type, detail_desc, created_by, created_at
                )
                VALUES (
                  gen_random_uuid(), CAST(:pid AS uuid), :dtype, :desc, :created_by, NOW()
                )
                """
            ),
            {
                "pid": proj_id,
                "dtype": ALL_FLOW_DETAIL_TYPE,
                "desc": desc,
                "created_by": modified_by,
            },
        )
    return payload


def writeback_pin_coords_to_dim_loc(
    conn: Any,
    *,
    proj_id: str,
    pins: list[dict[str, Any]] | None,
) -> int:
    """Merge edited pin lat/lng (+ optional display_name) into matching dim_loc.payload rows."""
    updated = 0
    for pin in pins or []:
        if not isinstance(pin, dict):
            continue
        loc_index = str(pin.get("loc_index") or pin.get("pin_key") or pin.get("code") or "").strip()
        if not loc_index:
            continue
        lat = pin.get("lat")
        lng = pin.get("lng")
        try:
            lat_f = float(lat)
            lng_f = float(lng)
        except (TypeError, ValueError):
            continue
        if lat_f != lat_f or lng_f != lng_f:  # NaN
            continue

        patch: dict[str, Any] = {
            "lat": lat_f,
            "lng": lng_f,
            "source": "all_flow_edit",
        }
        display_name = str(pin.get("display_name") or "").strip()
        if display_name:
            patch["display_name"] = display_name

        result = conn.execute(
            text(
                """
                UPDATE dim_loc
                SET payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)
                WHERE proj_id = CAST(:pid AS uuid)
                  AND (
                    LOWER(BTRIM(COALESCE(loc_index, ''))) = LOWER(:loc_index)
                    OR LOWER(BTRIM(COALESCE(payload->>'location_index', ''))) = LOWER(:loc_index)
                  )
                """
            ),
            {
                "pid": proj_id,
                "loc_index": loc_index,
                "payload": json_dumps_db(patch),
            },
        )
        updated += int(result.rowcount or 0)
    return updated
