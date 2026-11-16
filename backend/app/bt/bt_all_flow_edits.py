"""Persist All Flow hand-edits to tbl_deliv_*.

TMC writes an overlay (payload source all_flow_tmc) so reload can patch plotted
CSV counts. ATR updates a matching deliverable object when loc, movement, and
interval already exist — accept/reject is not required. When no row matches,
ATR inserts an all_flow_atr overlay so the edit still lands in tbl_deliv_*.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text

from app.bt.bt_parse import normalize_interval_datetime, parse_interval_start
from app.count_data.lookups import location_index_lookup_values
from app.db import json_dumps_db
from app.services.location_index import filename_matches_loc_index
from app.services.vehicle_type_constants import vehicle_type_code_from_label
from app.trj.alg_class_save import CLASS_PAYLOAD_PREFIX
from app.trj.trj_atr_flow import ALG_PAYLOAD_PREFIX, atr_code_for_zone

TMC_PAYLOAD_SOURCE = "all_flow_tmc"
TMC_PAYLOAD_PREFIX = '{"source":"all_flow_tmc",'
TMC_PAYLOAD_VERSION = 1
ATR_OVERLAY_SOURCE = "all_flow_atr"
ATR_OVERLAY_PREFIX = '{"source":"all_flow_atr",'
ATR_OVERLAY_VERSION = 1


def _sql(statement: str):
    # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text
    return text(statement)  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.


def interval_key(value: Any) -> tuple[int, int, int, int, int] | None:
    """Year-month-day-hour-minute so padded and unpadded labels match."""
    moment: datetime | None
    if isinstance(value, datetime):
        moment = value
    else:
        moment = parse_interval_start(str(value or ""))
    if moment is None:
        return None
    if moment.tzinfo is not None:
        moment = moment.replace(tzinfo=None)
    moment = normalize_interval_datetime(moment)
    return (moment.year, moment.month, moment.day, moment.hour, moment.minute)


def loc_lookup_values(loc: str, *, atr: bool = False) -> list[str]:
    """dim_loc.loc_index spellings that mean this All Flow loc."""
    raw = str(loc or "").strip()
    values: list[str] = []
    seen: set[str] = set()

    def add(candidate: str | None) -> None:
        text_value = str(candidate or "").strip()
        if not text_value:
            return
        key = text_value.lower()
        if key in seen:
            return
        seen.add(key)
        values.append(text_value)

    for item in location_index_lookup_values(raw) or [raw]:
        add(item)
    if atr:
        code = atr_code_for_zone(raw)
        add(code)
        add(raw)
        if code.startswith("a"):
            add(code[1:])
            add(f"a{code[1:].lstrip('0') or '0'}")
    return values


def overlay_entry_key(entry: dict[str, Any]) -> tuple[str, str, str, str, str]:
    return (
        str(entry.get("study") or ""),
        str(entry.get("loc") or ""),
        str(entry.get("interval") or ""),
        str(entry.get("movement") or ""),
        str(entry.get("class_key") or entry.get("classKey") or ""),
    )


def merge_overlay_entries(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Incoming cells replace matching overlay cells. Other saved cells stay."""
    merged = {overlay_entry_key(entry): entry for entry in existing}
    for entry in incoming:
        merged[overlay_entry_key(entry)] = entry
    return list(merged.values())


def normalize_edit(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    study = str(raw.get("study") or "").strip().lower()
    if study not in {"tmc", "atr"}:
        return None
    loc = str(raw.get("loc") or "").strip()
    interval = str(raw.get("interval") or "").strip()
    movement = str(raw.get("movement") or "").strip().upper()
    class_key = str(raw.get("class_key") or raw.get("classKey") or "").strip()
    try:
        value = int(raw.get("value"))
    except (TypeError, ValueError):
        return None
    if not loc or not interval or not movement or value < 0:
        return None
    if interval_key(interval) is None:
        return None
    return {
        "study": study,
        "loc": loc.lower() if study == "atr" else loc,
        "interval": interval,
        "movement": movement,
        "class_key": class_key,
        "value": value,
    }


def normalize_edits(raw_edits: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str, str, str]] = set()
    for raw in raw_edits or []:
        item = normalize_edit(raw)
        if not item:
            continue
        key = overlay_entry_key(item)
        if key in seen:
            items = [row for row in items if overlay_entry_key(row) != key]
        seen.add(key)
        items.append(item)
    return items


def tmc_overlay_payload(interval: str, class_key: str) -> str:
    return json_dumps_db(
        {
            "source": TMC_PAYLOAD_SOURCE,
            "version": TMC_PAYLOAD_VERSION,
            "interval": interval,
            "class_key": class_key or "",
        },
        separators=(",", ":"),
    )


def atr_overlay_payload(interval: str, class_key: str) -> str:
    return json_dumps_db(
        {
            "source": ATR_OVERLAY_SOURCE,
            "version": ATR_OVERLAY_VERSION,
            "interval": interval,
            "class_key": class_key or "",
        },
        separators=(",", ":"),
    )


def _payload_dict(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _project_locs(conn: Any, project_code: str) -> list[tuple[str, str]]:
    rows = conn.execute(
        _sql(
            """
            SELECT l.loc_id::text, BTRIM(l.loc_index)
            FROM dim_loc l
            JOIN dim_proj p ON p.proj_id = l.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project)
            """
        ),
        {"project": project_code},
    ).fetchall()
    return [(str(loc_id), str(loc_index or "").strip()) for loc_id, loc_index in rows]


def _match_loc_id(locs: list[tuple[str, str]], loc: str, *, atr: bool) -> str | None:
    wanted = {value.lower() for value in loc_lookup_values(loc, atr=atr)}
    for loc_id, loc_index in locs:
        if loc_index.lower() in wanted:
            return loc_id
    return None


def _tmc_trans_id(conn: Any, project_code: str, loc: str, class_key: str) -> str | None:
    rows = conn.execute(
        _sql(
            """
            SELECT d.trans_id::text, d.file_name
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project)
              AND d.source = 'csv'
            ORDER BY d.created_at DESC NULLS LAST
            """
        ),
        {"project": project_code},
    ).fetchall()
    typed = []
    loc_only = []
    needle = str(class_key or "").strip().lower()
    for trans_id, file_name in rows:
        if not filename_matches_loc_index(file_name, loc):
            continue
        loc_only.append(str(trans_id))
        if needle and needle in str(file_name or "").lower():
            typed.append(str(trans_id))
    if typed:
        return typed[0]
    if loc_only:
        return loc_only[0]
    return str(rows[0][0]) if rows else None


def _vehicle_type_id(conn: Any, class_key: str) -> str | None:
    code = vehicle_type_code_from_label(class_key) or str(class_key or "").strip().upper()
    if not code:
        return None
    row = conn.execute(
        _sql(
            """
            SELECT vehicle_type_id::text
            FROM dim_vehicle_type
            WHERE UPPER(BTRIM(type_code)) = :code
               OR UPPER(BTRIM(COALESCE(manual_count_folder, ''))) = :folder
            LIMIT 1
            """
        ),
        {"code": code, "folder": str(class_key or "").strip().upper()},
    ).fetchone()
    return str(row[0]) if row else None


def load_tmc_overlay_edits(conn: Any, project_code: str, loc_id: str | None = None) -> list[dict[str, Any]]:
    """Saved TMC overlay cells, same shape the All Flow cache uses."""
    sql = """
        SELECT l.loc_index, j.interval_start, j.payload, UPPER(BTRIM(o.movement)), o.count_value
        FROM tbl_deliv_job_trans j
        JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
        JOIN dim_loc l ON l.loc_id = j.loc_id
        JOIN dim_proj p ON p.proj_id = l.proj_id
        WHERE LOWER(p.project_code) = LOWER(:project)
          AND j.payload LIKE :prefix
    """
    params: dict[str, Any] = {"project": project_code, "prefix": f"{TMC_PAYLOAD_PREFIX}%"}
    if loc_id:
        sql += " AND j.loc_id = CAST(:loc_id AS uuid)"
        params["loc_id"] = loc_id
    rows = conn.execute(_sql(sql), params).fetchall()
    edits: list[dict[str, Any]] = []
    for loc_index, interval_start, payload_raw, movement, count_value in rows:
        payload = _payload_dict(payload_raw)
        interval = str(payload.get("interval") or "").strip()
        if not interval and interval_start is not None:
            moment = interval_start.replace(tzinfo=None) if getattr(interval_start, "tzinfo", None) else interval_start
            if isinstance(moment, datetime):
                interval = f"{moment.month}/{moment.day}/{moment.year} {moment.hour}:{moment.minute:02d}"
        class_key = str(payload.get("class_key") or "")
        loc = str(loc_index or "").strip()
        if loc.isdigit():
            loc = loc.zfill(3)
        try:
            value = int(count_value)
        except (TypeError, ValueError):
            continue
        if not interval or not movement:
            continue
        edits.append({
            "study": "tmc",
            "loc": loc,
            "interval": interval,
            "movement": str(movement),
            "class_key": class_key,
            "value": value,
        })
    return edits


def _rewrite_tmc_loc(
    conn: Any,
    *,
    loc_id: str,
    trans_id: str,
    entries: list[dict[str, Any]],
    created_by: str | None,
) -> int:
    conn.execute(
        _sql(
            """
            DELETE FROM tbl_deliv_job_trans
            WHERE loc_id = CAST(:loc_id AS uuid)
              AND payload LIKE :prefix
            """
        ),
        {"loc_id": loc_id, "prefix": f"{TMC_PAYLOAD_PREFIX}%"},
    )
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for entry in entries:
        grouped.setdefault((entry["interval"], entry["class_key"]), []).append(entry)
    type_ids: dict[str, str | None] = {}
    object_count = 0
    for (interval, class_key), cells in grouped.items():
        moment = parse_interval_start(interval)
        if moment is None:
            continue
        job_txn_id = uuid.uuid4()
        conn.execute(
            _sql(
                """
                INSERT INTO tbl_deliv_job_trans
                    (job_txn_id, trans_id, loc_id, interval_start, payload, created_by)
                VALUES
                    (:job_txn_id, CAST(:trans_id AS uuid), CAST(:loc_id AS uuid),
                     :interval_start, :payload, :created_by)
                """
            ),
            {
                "job_txn_id": job_txn_id,
                "trans_id": trans_id,
                "loc_id": loc_id,
                "interval_start": normalize_interval_datetime(moment),
                "payload": tmc_overlay_payload(interval, class_key),
                "created_by": created_by,
            },
        )
        if class_key not in type_ids:
            type_ids[class_key] = _vehicle_type_id(conn, class_key)
        vehicle_type_id = type_ids[class_key]
        for cell in cells:
            conn.execute(
                _sql(
                    """
                    INSERT INTO tbl_deliv_object
                        (trans_obj_id, job_txn_id, movement, vehicle_type_id, count_value)
                    VALUES
                        (:trans_obj_id, :job_txn_id, :movement,
                         :vehicle_type_id, :count_value)
                    """
                ),
                {
                    "trans_obj_id": uuid.uuid4(),
                    "job_txn_id": job_txn_id,
                    "movement": cell["movement"],
                    "vehicle_type_id": vehicle_type_id,
                    "count_value": cell["value"],
                },
            )
            object_count += 1
    return object_count


def save_tmc_overlay(
    conn: Any,
    project_code: str,
    edits: list[dict[str, Any]],
    created_by: str | None,
) -> int:
    if not edits:
        return 0
    locs = _project_locs(conn, project_code)
    written = 0
    by_loc: dict[str, list[dict[str, Any]]] = {}
    for entry in edits:
        by_loc.setdefault(entry["loc"], []).append(entry)
    for loc, incoming in by_loc.items():
        loc_id = _match_loc_id(locs, loc, atr=False)
        if not loc_id:
            raise ValueError(f"Location {loc} is not in this project.")
        trans_id = _tmc_trans_id(conn, project_code, loc, incoming[0]["class_key"])
        if not trans_id:
            raise ValueError(f"No TMC upload found for location {loc}.")
        existing = load_tmc_overlay_edits(conn, project_code, loc_id)
        merged = merge_overlay_entries(existing, incoming)
        written += _rewrite_tmc_loc(
            conn,
            loc_id=loc_id,
            trans_id=trans_id,
            entries=merged,
            created_by=created_by,
        )
    return written


def _atr_payload_kind(payload_raw: Any) -> str:
    """alg, class, overlay, tmc, or empty for a generic deliverable row."""
    payload = _payload_dict(payload_raw)
    source = str(payload.get("source") or "").strip().lower()
    if source == TMC_PAYLOAD_SOURCE:
        return "tmc"
    if source == ATR_OVERLAY_SOURCE:
        return "overlay"
    if source == "alg_class_report":
        return "class"
    text_value = str(payload_raw or "").strip()
    if source == "alg_report" or text_value == "alg_report:v1" or text_value.startswith(ALG_PAYLOAD_PREFIX):
        return "alg"
    if CLASS_PAYLOAD_PREFIX in text_value:
        return "class"
    if '{"source":"alg_report"' in text_value.replace(" ", ""):
        return "alg"
    return ""


def _atr_candidate_rows(conn: Any, project_code: str) -> list[tuple[Any, ...]]:
    """Every non-TMC deliverable object of the project. Accept/reject is not required."""
    return conn.execute(
        _sql(
            """
            SELECT o.trans_obj_id::text, BTRIM(l.loc_index), j.interval_start,
                   UPPER(BTRIM(o.movement)), j.payload, v.type_code
            FROM tbl_deliv_object o
            JOIN tbl_deliv_job_trans j ON j.job_txn_id = o.job_txn_id
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            LEFT JOIN dim_vehicle_type v ON v.vehicle_type_id = o.vehicle_type_id
            WHERE LOWER(p.project_code) = LOWER(:project)
              AND (j.payload IS NULL OR j.payload NOT LIKE :tmc_prefix)
            """
        ),
        {"project": project_code, "tmc_prefix": f"{TMC_PAYLOAD_PREFIX}%"},
    ).fetchall()


def _atr_row_matches(row: tuple[Any, ...], edit: dict[str, Any], loc_values: set[str]) -> bool:
    _obj_id, loc_index, interval_start, movement, payload_raw, type_code = row
    if str(loc_index or "").strip().lower() not in loc_values:
        return False
    if str(movement or "") != edit["movement"]:
        return False
    if interval_key(interval_start) != interval_key(edit["interval"]):
        return False
    kind = _atr_payload_kind(payload_raw)
    if kind == "tmc":
        return False
    class_key = edit["class_key"]
    overlay_class = str(_payload_dict(payload_raw).get("class_key") or "")
    type_name = str(type_code or "").strip().upper()
    if class_key:
        wanted = class_key.upper()
        if kind == "class" or kind == "":
            return type_name == wanted
        if kind == "overlay":
            return overlay_class.upper() == wanted
        return False
    if kind == "class":
        return False
    if kind == "overlay":
        return not overlay_class
    return True


def _atr_trans_id(conn: Any, project_code: str, loc_id: str) -> str | None:
    row = conn.execute(
        _sql(
            """
            SELECT j.trans_id::text AS run_trans_id
            FROM tbl_deliv_job_trans j
            WHERE j.loc_id = CAST(:loc_id AS uuid)
            ORDER BY j.created_at DESC NULLS LAST
            LIMIT 1
            """
        ),
        {"loc_id": loc_id},
    ).fetchone()
    if row and row[0]:
        return str(row[0])
    row = conn.execute(
        _sql(
            """
            SELECT d.trans_id::text AS run_trans_id
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project)
            ORDER BY d.created_at DESC NULLS LAST
            LIMIT 1
            """
        ),
        {"project": project_code},
    ).fetchone()
    return str(row[0]) if row and row[0] else None


def _write_atr_overlay(
    conn: Any,
    *,
    loc_id: str,
    trans_id: str,
    entries: list[dict[str, Any]],
    created_by: str | None,
) -> int:
    type_ids: dict[str, str | None] = {}
    written = 0
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for entry in entries:
        grouped.setdefault((entry["interval"], entry["class_key"]), []).append(entry)
    for (interval, class_key), cells in grouped.items():
        moment = parse_interval_start(interval)
        if moment is None:
            continue
        job_txn_id = uuid.uuid4()
        conn.execute(
            _sql(
                """
                INSERT INTO tbl_deliv_job_trans
                    (job_txn_id, trans_id, loc_id, interval_start, payload, created_by)
                VALUES
                    (:job_txn_id, CAST(:trans_id AS uuid), CAST(:loc_id AS uuid),
                     :interval_start, :payload, :created_by)
                """
            ),
            {
                "job_txn_id": job_txn_id,
                "trans_id": trans_id,
                "loc_id": loc_id,
                "interval_start": normalize_interval_datetime(moment),
                "payload": atr_overlay_payload(interval, class_key),
                "created_by": created_by,
            },
        )
        if class_key not in type_ids:
            type_ids[class_key] = _vehicle_type_id(conn, class_key) if class_key else None
        for cell in cells:
            conn.execute(
                _sql(
                    """
                    INSERT INTO tbl_deliv_object
                        (trans_obj_id, job_txn_id, movement, vehicle_type_id, count_value)
                    VALUES
                        (:trans_obj_id, :job_txn_id, :movement,
                         :vehicle_type_id, :count_value)
                    """
                ),
                {
                    "trans_obj_id": uuid.uuid4(),
                    "job_txn_id": job_txn_id,
                    "movement": cell["movement"],
                    "vehicle_type_id": type_ids[class_key],
                    "count_value": cell["value"],
                },
            )
            written += 1
    return written


def _stamp_editor(conn: Any, trans_obj_id: str, created_by: str | None) -> None:
    """An in-place edit records who changed the interval on its deliverable row."""
    if not created_by:
        return
    conn.execute(
        _sql(
            """
            UPDATE tbl_deliv_job_trans
            SET created_by = :created_by
            WHERE job_txn_id = (
                SELECT job_txn_id FROM tbl_deliv_object
                WHERE trans_obj_id = CAST(:trans_obj_id AS uuid)
            )
            """
        ),
        {"created_by": created_by, "trans_obj_id": trans_obj_id},
    )


def save_atr_overrides(
    conn: Any,
    project_code: str,
    edits: list[dict[str, Any]],
    created_by: str | None = None,
) -> int:
    if not edits:
        return 0
    rows = _atr_candidate_rows(conn, project_code)
    updated = 0
    missing: list[dict[str, Any]] = []
    loc_values_by_edit = {
        id(edit): {value.lower() for value in loc_lookup_values(edit["loc"], atr=True)}
        for edit in edits
    }
    for edit in edits:
        matches = [
            str(row[0])
            for row in rows
            if _atr_row_matches(row, edit, loc_values_by_edit[id(edit)])
        ]
        if not matches:
            missing.append(edit)
            continue
        for trans_obj_id in matches:
            conn.execute(
                _sql(
                    """
                    UPDATE tbl_deliv_object
                    SET count_value = :value
                    WHERE trans_obj_id = CAST(:trans_obj_id AS uuid)
                    """
                ),
                {"value": edit["value"], "trans_obj_id": trans_obj_id},
            )
            _stamp_editor(conn, trans_obj_id, created_by)
            updated += 1
    if not missing:
        return updated
    locs = _project_locs(conn, project_code)
    by_loc: dict[str, list[dict[str, Any]]] = {}
    for edit in missing:
        by_loc.setdefault(edit["loc"], []).append(edit)
    for loc, incoming in by_loc.items():
        loc_id = _match_loc_id(locs, loc, atr=True)
        if not loc_id:
            raise ValueError(f"Location {loc} is not in this project.")
        trans_id = _atr_trans_id(conn, project_code, loc_id)
        if not trans_id:
            raise ValueError(f"No deliverable run found for location {loc}.")
        updated += _write_atr_overlay(
            conn,
            loc_id=loc_id,
            trans_id=trans_id,
            entries=incoming,
            created_by=created_by,
        )
    return updated


def save_all_flow_edits(
    conn: Any,
    *,
    project_code: str,
    edits: Any,
    created_by: str | None = None,
) -> dict[str, Any]:
    items = normalize_edits(edits)
    if not items:
        raise ValueError("No edited counts to save.")
    tmc = [item for item in items if item["study"] == "tmc"]
    atr = [item for item in items if item["study"] == "atr"]
    tmc_n = save_tmc_overlay(conn, project_code, tmc, created_by)
    atr_n = save_atr_overrides(conn, project_code, atr, created_by)
    return {"ok": True, "tmc": tmc_n, "atr": atr_n}


def load_atr_overlay_edits(conn: Any, project_code: str) -> list[dict[str, Any]]:
    """Saved ATR overlay cells, loc spelled as the All Flow pin (a001)."""
    rows = conn.execute(
        _sql(
            """
            SELECT l.loc_index, j.interval_start, j.payload, UPPER(BTRIM(o.movement)), o.count_value
            FROM tbl_deliv_job_trans j
            JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project)
              AND j.payload LIKE :prefix
            """
        ),
        {"project": project_code, "prefix": f"{ATR_OVERLAY_PREFIX}%"},
    ).fetchall()
    edits: list[dict[str, Any]] = []
    for loc_index, interval_start, payload_raw, movement, count_value in rows:
        payload = _payload_dict(payload_raw)
        interval = str(payload.get("interval") or "").strip()
        if not interval and interval_start is not None:
            moment = interval_start.replace(tzinfo=None) if getattr(interval_start, "tzinfo", None) else interval_start
            if isinstance(moment, datetime):
                interval = f"{moment.month}/{moment.day}/{moment.year} {moment.hour}:{moment.minute:02d}"
        class_key = str(payload.get("class_key") or "")
        loc = str(loc_index or "").strip()
        loc = (atr_code_for_zone(loc) or loc).lower()
        try:
            value = int(count_value)
        except (TypeError, ValueError):
            continue
        if not interval or not movement:
            continue
        edits.append({
            "study": "atr",
            "loc": loc,
            "interval": interval,
            "movement": str(movement),
            "class_key": class_key,
            "value": value,
        })
    return edits


def load_all_flow_saved_edits(conn: Any, project_code: str) -> list[dict[str, Any]]:
    """TMC overlay plus ATR overlay. In-place ATR updates reload with the ALG files."""
    return load_tmc_overlay_edits(conn, project_code) + load_atr_overlay_edits(conn, project_code)
