"""Persist All Flow layout into ``dim_loc.payload`` (per location).

Source of truth: each location's ``dim_loc.payload.all_flow`` (+ top-level ``lat``/``lng``/
``display_name``). Project-level UI / iterate adjusts are mirrored under
``payload.all_flow.project`` on every updated loc so Analytics can reload by project.

``tbl_proj_details`` is reserved for PSU / other project details — not All Flow.
Legacy ``detail_type = 'all_flow'`` rows are read once as a fallback until the next save.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import text

from app.db import json_dumps_db

ALL_FLOW_DETAIL_TYPE = "all_flow"  # legacy tbl_proj_details only (read fallback)
ALL_FLOW_STATE_VERSION = 1
ALL_FLOW_PAYLOAD_KEY = "all_flow"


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


def _norm_index(raw: Any) -> str:
    token = str(raw or "").strip()
    if not token:
        return ""
    if token.isdigit():
        return str(int(token)).zfill(3)
    return token


def _atr_row_index(loc_index: str) -> str:
    """a001 -> 001: the project's own row that the ATR KMZ pin sits on. Empty for any other index."""
    token = str(loc_index or "").strip()
    if len(token) > 1 and token[0] in "aA" and token[1:].isdigit():
        return str(int(token[1:])).zfill(3)
    return ""


def _float_or_none(raw: Any) -> float | None:
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    if value != value:  # NaN
        return None
    return value


def _legacy_load_from_proj_details(conn: Any, *, proj_id: str) -> dict[str, Any] | None:
    """Temporary fallback for All Flow rows previously stored in tbl_proj_details."""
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


def _pin_slice_from_payload(
    *,
    loc_id: str,
    loc_index: str | None,
    payload: dict[str, Any],
) -> dict[str, Any] | None:
    """Build one pin row (+ optional cells/slots/arrows/camera) from a dim_loc payload."""
    af = payload.get(ALL_FLOW_PAYLOAD_KEY)
    af_dict = af if isinstance(af, dict) else {}

    lat = _float_or_none(payload.get("lat"))
    lng = _float_or_none(payload.get("lng"))
    if lat is None or lng is None:
        return None

    pin_key = _norm_index(
        af_dict.get("pin_key")
        or af_dict.get("code")
        or payload.get("location_index")
        or loc_index
    )
    if not pin_key:
        return None

    code = _norm_index(af_dict.get("code") or loc_index or pin_key) or pin_key
    display_name = str(
        af_dict.get("display_name") or payload.get("display_name") or code
    ).strip() or code

    pin = {
        "pin_key": pin_key,
        "loc_id": loc_id,
        "loc_index": code,
        "location_key": af_dict.get("location_key") or pin_key,
        "lat": lat,
        "lng": lng,
        "code": code,
        "display_name": display_name,
        "in_scope": af_dict.get("in_scope", True) is not False,
    }

    extras: dict[str, Any] = {"pin": pin}
    cells = af_dict.get("cells")
    if isinstance(cells, dict) and cells:
        extras["cells"] = cells
    slots = af_dict.get("node_slots")
    if isinstance(slots, list) and slots:
        extras["node_slots"] = slots
    arrows = af_dict.get("arrows")
    if isinstance(arrows, list) and arrows:
        extras["arrows"] = arrows
    camera = af_dict.get("close_map_camera")
    if isinstance(camera, dict) and camera:
        extras["close_map_camera"] = camera

    project = af_dict.get("project")
    if isinstance(project, dict) and project:
        extras["project"] = project

    return extras


def load_all_flow_state(conn: Any, *, proj_id: str) -> dict[str, Any] | None:
    """Assemble All Flow snapshot from ``dim_loc.payload`` rows for ``proj_id``."""
    rows = conn.execute(
        text(
            """
            SELECT
              loc_id::text,
              loc_index,
              payload
            FROM dim_loc
            WHERE proj_id = CAST(:pid AS uuid)
              AND payload IS NOT NULL
              AND payload ? 'lat'
              AND payload ? 'lng'
            ORDER BY
              COALESCE(NULLIF(BTRIM(loc_index), ''), NULLIF(BTRIM(payload->>'location_index'), ''))
            """
        ),
        {"pid": proj_id},
    ).fetchall()

    pins: list[dict[str, Any]] = []
    cells_by_key: dict[str, Any] = {}
    slots_by_key: dict[str, Any] = {}
    arrows_by_key: dict[str, Any] = {}
    camera_by_key: dict[str, Any] = {}
    project_meta: dict[str, Any] = {}
    has_all_flow_slice = False

    for loc_id, loc_index, payload_raw in rows:
        payload = _as_dict(payload_raw)
        if not payload:
            continue
        if ALL_FLOW_PAYLOAD_KEY in payload:
            has_all_flow_slice = True
        elif str(payload.get("source") or "").strip() != "all_flow_edit":
            # KMZ-only coords without All Flow edits — skip (project-locations owns those).
            continue

        sliced = _pin_slice_from_payload(
            loc_id=str(loc_id),
            loc_index=loc_index,
            payload=payload,
        )
        if not sliced:
            continue

        pin = sliced["pin"]
        pin_key = pin["pin_key"]
        if any(p["pin_key"] == pin_key for p in pins):
            continue  # an older a001 row and the ATR-flagged 001 row carry the same pin
        pins.append(pin)
        if "cells" in sliced:
            cells_by_key[pin_key] = sliced["cells"]
        if "node_slots" in sliced:
            slots_by_key[pin_key] = sliced["node_slots"]
        if "arrows" in sliced:
            arrows_by_key[pin_key] = sliced["arrows"]
        if "close_map_camera" in sliced:
            camera_by_key[pin_key] = sliced["close_map_camera"]
        if not project_meta and "project" in sliced:
            project_meta = sliced["project"]

    if pins and has_all_flow_slice:
        state: dict[str, Any] = {
            "version": int(project_meta.get("version") or ALL_FLOW_STATE_VERSION),
            "pins": pins,
            "cells_by_pin_key": cells_by_key,
            "node_slots_by_pin_key": slots_by_key,
            "arrows_by_pin_key": arrows_by_key,
            "close_map_camera_by_pin_key": camera_by_key,
        }
        ui = project_meta.get("ui")
        if isinstance(ui, dict):
            state["ui"] = ui
        iterate_adj = project_meta.get("iterate_adj_by_pair_key")
        if isinstance(iterate_adj, dict):
            state["iterate_adj_by_pair_key"] = iterate_adj
        if project_meta.get("updated_at"):
            state["updated_at"] = project_meta["updated_at"]
        if project_meta.get("updated_by"):
            state["updated_by"] = project_meta["updated_by"]
        return state

    # Prefer legacy tbl_proj_details snapshot until the next save migrates into dim_loc.
    legacy = _legacy_load_from_proj_details(conn, proj_id=proj_id)
    if legacy:
        return legacy

    # Older pin-move writeback only (lat/lng, no cells/arrows yet).
    if pins:
        return {
            "version": ALL_FLOW_STATE_VERSION,
            "pins": pins,
            "cells_by_pin_key": cells_by_key,
            "node_slots_by_pin_key": slots_by_key,
            "arrows_by_pin_key": arrows_by_key,
            "close_map_camera_by_pin_key": camera_by_key,
        }

    return None


def upsert_all_flow_state(
    conn: Any,
    *,
    proj_id: str,
    state: dict[str, Any],
    modified_by: str | None = None,
) -> tuple[dict[str, Any], int]:
    """Write All Flow pin slices into matching ``dim_loc.payload`` rows.

    Returns ``(assembled_state, dim_loc_updated_count)``.
    """
    raw = dict(state or {})
    pins = raw.get("pins") if isinstance(raw.get("pins"), list) else []
    cells_by_key = raw.get("cells_by_pin_key") if isinstance(raw.get("cells_by_pin_key"), dict) else {}
    slots_by_key = (
        raw.get("node_slots_by_pin_key") if isinstance(raw.get("node_slots_by_pin_key"), dict) else {}
    )
    arrows_by_key = raw.get("arrows_by_pin_key") if isinstance(raw.get("arrows_by_pin_key"), dict) else {}
    camera_by_key = (
        raw.get("close_map_camera_by_pin_key")
        if isinstance(raw.get("close_map_camera_by_pin_key"), dict)
        else {}
    )

    updated_at = _now_iso()
    project_block: dict[str, Any] = {
        "version": ALL_FLOW_STATE_VERSION,
        "updated_at": updated_at,
    }
    if modified_by:
        project_block["updated_by"] = str(modified_by)
    ui = raw.get("ui")
    if isinstance(ui, dict):
        project_block["ui"] = ui
    iterate_adj = raw.get("iterate_adj_by_pair_key")
    if isinstance(iterate_adj, dict):
        project_block["iterate_adj_by_pair_key"] = iterate_adj

    updated = 0
    stored_pins: list[dict[str, Any]] = []

    for pin in pins:
        if not isinstance(pin, dict):
            continue
        loc_index = _norm_index(
            pin.get("loc_index") or pin.get("pin_key") or pin.get("code")
        )
        if not loc_index:
            continue
        lat = _float_or_none(pin.get("lat"))
        lng = _float_or_none(pin.get("lng"))
        if lat is None or lng is None:
            continue

        pin_key = _norm_index(pin.get("pin_key") or loc_index) or loc_index
        code = _norm_index(pin.get("code") or loc_index) or loc_index
        display_name = str(pin.get("display_name") or code).strip() or code

        all_flow: dict[str, Any] = {
            "version": ALL_FLOW_STATE_VERSION,
            "pin_key": pin_key,
            "code": code,
            "location_key": pin.get("location_key") or pin_key,
            "display_name": display_name,
            "in_scope": pin.get("in_scope", True) is not False,
            "project": project_block,
        }
        cells = cells_by_key.get(pin_key)
        if isinstance(cells, dict) and cells:
            all_flow["cells"] = cells
        slots = slots_by_key.get(pin_key)
        if isinstance(slots, list) and slots:
            all_flow["node_slots"] = slots
        arrows = arrows_by_key.get(pin_key)
        if isinstance(arrows, list) and arrows:
            all_flow["arrows"] = arrows
        camera = camera_by_key.get(pin_key)
        if isinstance(camera, dict) and camera:
            all_flow["close_map_camera"] = camera

        patch = {
            "lat": lat,
            "lng": lng,
            "display_name": display_name,
            "source": "all_flow_edit",
            ALL_FLOW_PAYLOAD_KEY: all_flow,
        }

        result = conn.execute(
            text(
                """
                UPDATE dim_loc
                SET payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                    modified_at = NOW()
                WHERE proj_id = CAST(:pid AS uuid)
                  AND (
                    LOWER(BTRIM(COALESCE(loc_index, ''))) = LOWER(:loc_index)
                    OR LOWER(BTRIM(COALESCE(payload->>'location_index', ''))) = LOWER(:loc_index)
                    OR (
                      payload->>'study_type' = 'ATR'
                      AND BTRIM(COALESCE(loc_index, '')) = NULLIF(:atr_row_index, '')
                    )
                  )
                """
            ),
            {
                "pid": proj_id,
                "loc_index": loc_index,
                "atr_row_index": _atr_row_index(loc_index),
                "payload": json_dumps_db(patch),
            },
        )
        rowcount = int(result.rowcount or 0)
        if rowcount <= 0:
            continue
        updated += rowcount
        stored_pins.append(
            {
                "pin_key": pin_key,
                "loc_id": pin.get("loc_id"),
                "loc_index": code,
                "location_key": pin.get("location_key") or pin_key,
                "lat": lat,
                "lng": lng,
                "code": code,
                "display_name": display_name,
                "in_scope": pin.get("in_scope", True) is not False,
            }
        )

    # Drop legacy All Flow snapshot so tbl_proj_details stays PSU-only going forward.
    if updated:
        conn.execute(
            text(
                """
                DELETE FROM tbl_proj_details
                WHERE proj_id = CAST(:pid AS uuid)
                  AND detail_type = :dtype
                """
            ),
            {"pid": proj_id, "dtype": ALL_FLOW_DETAIL_TYPE},
        )

    assembled: dict[str, Any] = {
        "version": ALL_FLOW_STATE_VERSION,
        "updated_at": updated_at,
        "pins": stored_pins,
        "cells_by_pin_key": {
            p["pin_key"]: cells_by_key[p["pin_key"]]
            for p in stored_pins
            if p["pin_key"] in cells_by_key
        },
        "node_slots_by_pin_key": {
            p["pin_key"]: slots_by_key[p["pin_key"]]
            for p in stored_pins
            if p["pin_key"] in slots_by_key
        },
        "arrows_by_pin_key": {
            p["pin_key"]: arrows_by_key[p["pin_key"]]
            for p in stored_pins
            if p["pin_key"] in arrows_by_key
        },
        "close_map_camera_by_pin_key": {
            p["pin_key"]: camera_by_key[p["pin_key"]]
            for p in stored_pins
            if p["pin_key"] in camera_by_key
        },
    }
    if modified_by:
        assembled["updated_by"] = str(modified_by)
    if isinstance(ui, dict):
        assembled["ui"] = ui
    if isinstance(iterate_adj, dict):
        assembled["iterate_adj_by_pair_key"] = iterate_adj

    return assembled, updated


def writeback_pin_coords_to_dim_loc(
    conn: Any,
    *,
    proj_id: str,
    pins: list[dict[str, Any]] | None,
) -> int:
    """Deprecated shim — prefer ``upsert_all_flow_state``.

    Still merges lat/lng (+ display_name) for callers that only move pins.
    """
    updated = 0
    for pin in pins or []:
        if not isinstance(pin, dict):
            continue
        loc_index = _norm_index(pin.get("loc_index") or pin.get("pin_key") or pin.get("code"))
        if not loc_index:
            continue
        lat = _float_or_none(pin.get("lat"))
        lng = _float_or_none(pin.get("lng"))
        if lat is None or lng is None:
            continue

        patch: dict[str, Any] = {
            "lat": lat,
            "lng": lng,
            "source": "all_flow_edit",
        }
        display_name = str(pin.get("display_name") or "").strip()
        if display_name:
            patch["display_name"] = display_name

        result = conn.execute(
            text(
                """
                UPDATE dim_loc
                SET payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb),
                    modified_at = NOW()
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
