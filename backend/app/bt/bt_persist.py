"""BT database plotting and persistence (dim_job_trans, tbl_job_trans, dim_loc)."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import logging
import re
import uuid
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine, json_dumps_db
from app.bt.bt_paths import logical_plot_object_name, normalize_plot_object_name
from app.bt.bt_kmz import atr_loc_index, atr_placemarks, parse_kmz_or_kml_bytes, tmc_placemarks
from app.bt.bt_parse import (
    build_dim_csv_payload,
    build_dim_loc_payload,
    find_duplicate_time_rows,
    get_project_base,
    normalize_interval_datetime,
    parse_interval_start,
    DEFAULT_INTERVAL_MINUTES,
    locations_dim_loc_payload,
    locations_result_payload,
    locations_result_to_dim_loc_fields,
    parse_csv_transactions,
    parse_locations_list_bytes,
    parse_location_index,
    parse_locations_list_location_number,
    parse_manual_count_location_index,
    resolve_locations_list_project_code,
    resolve_manual_count_project_code,
)
from app.bt.bt_records import upload_to_bt_row
from app.bt.bt_trans_object import BT_JOB_TRANS_OBJECT_JOIN, sql_coalesce_movement
from app.models.upload.records import UploadJobTrans
from app.services import job_trans_store

logger = logging.getLogger(__name__)


def _norm_interval(dt: datetime) -> datetime:
    return normalize_interval_datetime(dt)


def _parse_row_payload(payload_raw: Any) -> dict:
    if isinstance(payload_raw, dict):
        return payload_raw
    if isinstance(payload_raw, str):
        try:
            parsed = json.loads(payload_raw)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _interval_key_from_parts(payload: dict, interval_start: Any, movement: str | None) -> tuple[datetime, str] | None:
    time_text = str(payload.get("time") or "").strip()
    ts: datetime | None = None
    if time_text:
        parsed = parse_interval_start(time_text)
        if parsed is not None:
            ts = _norm_interval(parsed)
    if ts is None and isinstance(interval_start, datetime):
        raw = interval_start
        if raw.tzinfo is not None:
            raw = raw.replace(tzinfo=None)
        ts = _norm_interval(raw)
    movement_key = str(movement or "").strip().upper()
    if ts is None or not movement_key:
        return None
    return ts, movement_key


def _interval_key_from_upload_row(row: UploadJobTrans) -> tuple[datetime, str] | None:
    payload = row.payload if isinstance(row.payload, dict) else {}
    movement = None
    if row.trans_objects:
        movement = row.trans_objects[0].movement
    return _interval_key_from_parts(payload, row.interval_start, movement)


def _interval_key_from_bt_row(row: dict[str, Any]) -> tuple[datetime, str] | None:
    payload = row.get("payload")
    if not isinstance(payload, dict):
        payload = _parse_row_payload(payload)
    return _interval_key_from_parts(payload, row.get("interval_start"), row.get("movement"))


def _movement(entry_name: str | None, exit_name: str | None) -> str | None:
    """Derive movement code from compass entry/exit (raw_ingest parity); fallback if CSV header omitted movement."""
    entry = str(entry_name or "").strip().upper()
    exit_ = str(exit_name or "").strip().upper()
    mapping = {
        ("N", "S"): "ST",
        ("S", "N"): "NT",
        ("E", "W"): "WT",
        ("W", "E"): "ET",
        ("N", "E"): "NL",
        ("S", "W"): "SL",
        ("E", "S"): "EL",
        ("W", "N"): "WL",
        ("N", "W"): "NR",
        ("S", "E"): "SR",
        ("E", "N"): "ER",
        ("W", "S"): "WR",
        ("N", "N"): "NU",
        ("S", "S"): "SU",
        ("E", "E"): "EU",
        ("W", "W"): "WU",
    }
    return mapping.get((entry, exit_))

_HAS_OPENPYXL = importlib.util.find_spec("openpyxl") is not None
_HAS_XLRD = importlib.util.find_spec("xlrd") is not None


# ── Shared project / schema helpers ───────────────────────────────────────────


def _ensure_project(conn: Any, project_code: str, created_by: str | None = None) -> str:
    """Return dim_proj.proj_id; insert project row when missing (safe under concurrent plot)."""
    row = conn.execute(
        text("SELECT proj_id::text FROM dim_proj WHERE project_code = :code"),
        {"code": project_code},
    ).fetchone()
    if row:
        return row[0]

    new_id = str(uuid.uuid4())
    conn.execute(
        text("""
            INSERT INTO dim_proj (proj_id, project_code, status, active_flag, created_by)
            VALUES (CAST(:id AS uuid), :code, 'active', true, :created_by)
            ON CONFLICT (project_code) DO NOTHING
        """),
        {"id": new_id, "code": project_code, "created_by": created_by},
    )
    row = conn.execute(
        text("SELECT proj_id::text FROM dim_proj WHERE project_code = :code"),
        {"code": project_code},
    ).fetchone()
    if not row:
        raise RuntimeError(f"Could not resolve dim_proj for project_code={project_code!r}")
    return row[0]


def refresh_dim_loc_schema_cache() -> frozenset[str]:
    """Clear cached information_schema lookup (call after DB migrations)."""
    _dim_loc_column_names.cache_clear()
    return _dim_loc_column_names()


@lru_cache
def _dim_loc_column_names() -> frozenset[str]:
    engine = get_engine()
    if engine is None:
        return frozenset()
    schema = (get_settings().db_schema or "").strip() or "public"
    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = :schema AND table_name = 'dim_loc'
            """),
            {"schema": schema},
        ).fetchall()
    return frozenset(row[0] for row in rows)


def _dim_loc_has(column: str) -> bool:
    """True when dim_loc has optional columns (payload, loc_index) after migration."""
    return column in _dim_loc_column_names()


# ── dim_loc (Locations List + CSV location link) ─────────────────────────────


def _warn_dim_loc_schema_once() -> None:
    """Log when dim_loc is missing columns needed for Locations List parity."""
    global _dim_loc_schema_warned
    if _dim_loc_schema_warned:
        return
    cols = _dim_loc_column_names()
    missing = [c for c in ("payload", "loc_index") if c and c not in cols]
    if missing:
        logger.warning(
            "dim_loc missing column(s) %s — movements/metadata go to tbl_proj_details only. "
            "Apply the dim_loc schema migration (payload/loc_index columns) on the database.",
            ", ".join(missing),
        )
    _dim_loc_schema_warned = True


_dim_loc_schema_warned = False


def _canonical_location_index(location_index: str | None) -> str | None:
    """Single normalized loc_index form (001-style) for dim_loc insert/lookup."""
    if not location_index:
        return None
    raw = str(location_index).strip()
    if not raw:
        return None
    # a001 must stay a001 — parse_location_index("a001") would collapse to TMC 001.
    if raw[:1].lower() == "a":
        return atr_loc_index(raw) or raw
    return parse_location_index(raw) or raw


def _dim_loc_index_lock_keys(proj_id: str, location_index: str) -> tuple[int, int]:
    digest = hashlib.sha256(f"{proj_id}:{location_index}".encode("utf-8")).digest()

    def _signed_int32(raw: bytes) -> int:
        value = int.from_bytes(raw, byteorder="big", signed=False)
        return value - 2**32 if value >= 2**31 else value

    return _signed_int32(digest[:4]), _signed_int32(digest[4:8])


def _acquire_dim_loc_index_lock(conn: Any, *, proj_id: str, location_index: str) -> None:
    """Serialize dim_loc ensure for the same project + location index (MetroCount bulk races)."""
    key1, key2 = _dim_loc_index_lock_keys(proj_id, location_index)
    conn.execute(
        text("SELECT pg_advisory_xact_lock(:key1, :key2)"),
        {"key1": key1, "key2": key2},
    )


def _location_index_lookup_values(location_index: str | None) -> list[str]:
    """Normalized forms used when matching CSV filenames to dim_loc."""
    if not location_index:
        return []
    values: list[str] = []

    def add(value: str | None) -> None:
        if value and value not in values:
            values.append(value)

    raw = str(location_index).strip()
    add(raw)
    if raw[:1].lower() == "a":
        add(atr_loc_index(raw))
        return values
    padded = parse_location_index(raw)
    add(padded)
    digits = re.sub(r"\D", "", raw)
    if digits:
        try:
            add(str(int(digits)))
        except ValueError:
            pass
    return values


def _find_loc_id_by_index(conn: Any, proj_id: str, location_index: str) -> str | None:
    """Match loc_index column or payload->>'location_index' (001, 1, etc.)."""
    order_clause = "ORDER BY created_at ASC NULLS LAST, loc_id ASC"
    for idx in _location_index_lookup_values(location_index):
        if _dim_loc_has("loc_index"):
            row = conn.execute(
                text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
                    f"""
                    SELECT loc_id::text FROM dim_loc
                    WHERE proj_id = CAST(:pid AS uuid)
                      AND loc_index = :idx
                    {order_clause}
                    LIMIT 1
                    """
                ),
                {"pid": proj_id, "idx": idx},
            ).fetchone()
            if row:
                return row[0]

        if _dim_loc_has("payload"):
            row = conn.execute(
                text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
                    f"""
                    SELECT loc_id::text FROM dim_loc
                    WHERE proj_id = CAST(:pid AS uuid)
                      AND payload->>'location_index' = :idx
                    {order_clause}
                    LIMIT 1
                    """
                ),
                {"pid": proj_id, "idx": idx},
            ).fetchone()
            if row:
                return row[0]

    return None


def _find_loc_id_by_streets(conn: Any, proj_id: str, ns: str, ew: str) -> str | None:
    row = conn.execute(
        text("""
            SELECT loc_id::text FROM dim_loc
            WHERE proj_id = CAST(:pid AS uuid)
              AND COALESCE(loc_street_ns, '') = COALESCE(:ns, '')
              AND COALESCE(loc_street_ew, '') = COALESCE(:ew, '')
            LIMIT 1
        """),
        {"pid": proj_id, "ns": ns, "ew": ew},
    ).fetchone()
    return row[0] if row else None


def _find_loc_id_by_source_file(conn: Any, proj_id: str, source_file: str | None) -> str | None:
    if not source_file or not _dim_loc_has("payload"):
        return None
    row = conn.execute(
        text(
            """
            SELECT loc_id::text FROM dim_loc
            WHERE proj_id = CAST(:pid AS uuid)
              AND payload->>'source_file' = :source_file
            LIMIT 1
            """
        ),
        {"pid": proj_id, "source_file": source_file},
    ).fetchone()
    return row[0] if row else None


def _ensure_dim_loc_location_index(
    conn: Any,
    *,
    proj_id: str,
    location_index: str,
    ns: str,
    ew: str,
    city: str | None,
    county: str | None = None,
    source_file: str | None = None,
    dim_payload: dict[str, Any] | None = None,
    dedupe_by_index_only: bool = False,
) -> str | None:
    """Return dim_loc.loc_id; insert or backfill location index when the column exists."""
    canonical_index = _canonical_location_index(location_index)
    if not canonical_index:
        return None

    _acquire_dim_loc_index_lock(conn, proj_id=proj_id, location_index=canonical_index)

    has_street_values = bool((ns or "").strip() or (ew or "").strip())
    loc_id = _find_loc_id_by_index(conn, proj_id, canonical_index)

    if loc_id:
        sets, params = _dim_loc_update_sets(
            location_index=canonical_index,
            ns=ns,
            ew=ew,
            city=city,
            source_file=source_file,
            county=county,
            dim_payload=dim_payload,
        )
        params["loc_id"] = loc_id
        conn.execute(
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            params,
        )
        return loc_id

    # MetroCount rows often do not include NS/EW streets. Avoid collapsing all
    # blank-street rows to one dim_loc record when location_index columns are absent.
    # MetroCount NB/SB/EB/WB files share one loc_index — never dedupe by source_file alone.
    loc_id = None if dedupe_by_index_only else _find_loc_id_by_source_file(conn, proj_id, source_file)
    if loc_id:
        sets, params = _dim_loc_update_sets(
            location_index=canonical_index,
            ns=ns,
            ew=ew,
            city=city,
            source_file=source_file,
            county=county,
            dim_payload=dim_payload,
        )
        params["loc_id"] = loc_id
        conn.execute(
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            params,
        )
        return loc_id

    loc_id = _find_loc_id_by_streets(conn, proj_id, ns, ew) if has_street_values else None
    if loc_id:
        sets, params = _dim_loc_update_sets(
            location_index=canonical_index,
            ns=ns,
            ew=ew,
            city=city,
            source_file=source_file,
            county=county,
            dim_payload=dim_payload,
        )
        params["loc_id"] = loc_id
        conn.execute(
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            params,
        )
        return loc_id

    # Re-check after lock in case a concurrent MetroCount upload just inserted this index.
    loc_id = _find_loc_id_by_index(conn, proj_id, canonical_index)
    if loc_id:
        sets, params = _dim_loc_update_sets(
            location_index=canonical_index,
            ns=ns,
            ew=ew,
            city=city,
            source_file=source_file,
            county=county,
            dim_payload=dim_payload,
        )
        params["loc_id"] = loc_id
        conn.execute(
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            params,
        )
        return loc_id

    cols = ["loc_id", "proj_id", "loc_city", "loc_county", "loc_street_ns", "loc_street_ew"]
    vals = [
        "CAST(:loc_id AS uuid)",
        "CAST(:proj_id AS uuid)",
        ":city",
        ":county",
        ":ns",
        ":ew",
    ]
    params = {
        "loc_id": str(uuid.uuid4()),
        "proj_id": proj_id,
        "city": city,
        "county": county or None,
        "ns": ns or None,
        "ew": ew or None,
    }
    if _dim_loc_has("loc_index"):
        cols.append("loc_index")
        vals.append(":idx")
        params["idx"] = canonical_index
    if _dim_loc_has("payload"):
        cols.append("payload")
        vals.append("CAST(:payload AS jsonb)")
        payload_body = dict(dim_payload or {})
        payload_body.setdefault("location_index", canonical_index)
        payload_body.setdefault("source", "locations_list")
        if source_file:
            payload_body.setdefault("source_file", source_file)
        params["payload"] = json_dumps_db(payload_body)

    conn.execute(
        text(f"INSERT INTO dim_loc ({', '.join(cols)}) VALUES ({', '.join(vals)})"),  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        params,
    )
    return params["loc_id"]


def _resolve_loc_id(
    conn: Any,
    proj_id: str,
    location_index: str | None,
) -> str | None:
    if not location_index:
        return None
    return _find_loc_id_by_index(conn, proj_id, location_index)


def ensure_dim_loc_for_metrocount(
    conn: Any,
    *,
    proj_id: str,
    location_index: str,
    source_file: str | None = None,
    site_name: str | None = None,
) -> str | None:
    """
    Ensure dim_loc exists for a MetroCount file site prefix (loc_index).

    Inserts a minimal dim_loc row when none exists for this project + loc_index.
    """
    refresh_dim_loc_schema_cache()
    dim_payload: dict[str, Any] = {
        "location_index": location_index,
        "source": "metrocount",
    }
    if source_file:
        dim_payload["source_file"] = source_file
    if site_name:
        dim_payload["site_name"] = site_name
    canonical_index = _canonical_location_index(location_index) or location_index
    dim_payload["location_index"] = canonical_index
    return _ensure_dim_loc_location_index(
        conn,
        proj_id=proj_id,
        location_index=canonical_index,
        ns="",
        ew="",
        city=None,
        source_file=source_file,
        dim_payload=dim_payload,
        dedupe_by_index_only=True,
    )


def ensure_dim_loc_for_csv(
    conn: Any,
    *,
    proj_id: str,
    location_index: str,
    source_file: str | None = None,
) -> str | None:
    """
    Ensure dim_loc exists for a manual-count CSV location index.

    Inserts a minimal dim_loc row (index only; streets/city/county null) when none
    exists. Multiple vehicle-type CSVs sharing the same index (e.g. Bikes-001 and
    Cars-001) dedupe to one row. Locations List upload later enriches the same row.
    """
    refresh_dim_loc_schema_cache()
    canonical_index = _canonical_location_index(location_index)
    if not canonical_index:
        return None
    return _ensure_dim_loc_location_index(
        conn,
        proj_id=proj_id,
        location_index=canonical_index,
        ns="",
        ew="",
        city=None,
        source_file=source_file,
        dim_payload=build_dim_loc_payload(
            canonical_index,
            source="csv",
            source_file=source_file,
        ),
        dedupe_by_index_only=True,
    )


def _ensure_loc_id_for_csv(
    conn: Any,
    proj_id: str,
    location_index: str | None,
    *,
    source_file: str,
) -> str | None:
    """Resolve or create dim_loc for a manual-count CSV by location index."""
    if not location_index:
        return None
    return ensure_dim_loc_for_csv(
        conn,
        proj_id=proj_id,
        location_index=location_index,
        source_file=source_file,
    )


def _resolve_backfill_project_code(
    *,
    plot_project_code: str | None,
    destination_prefix: str,
) -> str | None:
    if plot_project_code:
        code = get_project_base(plot_project_code) or str(plot_project_code).strip()
        if code:
            return code
    path_base = get_project_base(destination_prefix.replace("/", "-"))
    return path_base or None


def backfill_bt_csv_loc_ids(
    conn: Any,
    *,
    project_code: str | None = None,
) -> dict[str, int]:
    """
    Link tbl_job_trans.loc_id for BT manual-count CSV plots where dim_loc now exists.

    Lookup only — never inserts dim_loc. Safe to run after Locations List and/or CSV plot.
    """
    linked_trans_ids = 0
    linked_rows = 0
    unresolved_trans_ids = 0

    if not project_code:
        return {
            "linked_trans_ids": 0,
            "linked_rows": 0,
            "unresolved_trans_ids": 0,
        }

    rows = conn.execute(
        text(
            """
            SELECT DISTINCT
              d.trans_id::text,
              d.proj_id::text,
              d.file_name,
              d.payload
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            WHERE d.source = 'csv'
              AND d.trans_type = 'source_file'
              AND t.loc_id IS NULL
              AND p.project_code = :project_code
            """
        ),
        {"project_code": project_code},
    ).fetchall()

    seen_trans: set[str] = set()
    for trans_id, proj_id, file_name, payload_raw in rows:
        if not trans_id or trans_id in seen_trans:
            continue
        seen_trans.add(trans_id)

        header_meta: dict | None = None
        if payload_raw is not None:
            try:
                payload = payload_raw if isinstance(payload_raw, dict) else json.loads(payload_raw)
                if isinstance(payload, dict):
                    header = payload.get("header")
                    header_meta = header if isinstance(header, dict) else None
            except (TypeError, ValueError, json.JSONDecodeError):
                header_meta = None

        location_index = parse_manual_count_location_index(file_name or "", header_meta)
        if not location_index:
            unresolved_trans_ids += 1
            logger.debug(
                "bt_loc_id_backfill_skip: trans_id=%s file=%s reason=no_location_index",
                trans_id,
                file_name,
            )
            continue

        loc_id = _resolve_loc_id(conn, proj_id, location_index)
        if not loc_id:
            unresolved_trans_ids += 1
            logger.debug(
                "bt_loc_id_backfill_skip: trans_id=%s file=%s location_index=%s reason=no_dim_loc",
                trans_id,
                file_name,
                location_index,
            )
            continue

        result = conn.execute(
            text(
                """
                UPDATE tbl_job_trans
                SET loc_id = CAST(:loc_id AS uuid)
                WHERE trans_id = CAST(:trans_id AS uuid)
                  AND loc_id IS NULL
                """
            ),
            {"loc_id": loc_id, "trans_id": trans_id},
        )
        updated = int(getattr(result, "rowcount", 0) or 0)
        if updated:
            linked_trans_ids += 1
            linked_rows += updated

    return {
        "linked_trans_ids": linked_trans_ids,
        "linked_rows": linked_rows,
        "unresolved_trans_ids": unresolved_trans_ids,
    }


def run_bt_loc_id_backfill_silent(
    *,
    plot_project_code: str | None = None,
    destination_prefix: str = "",
) -> None:
    """Best-effort loc_id link after BT plot; logs only, never raises to caller."""
    engine = get_engine()
    if engine is None:
        return

    project_code = _resolve_backfill_project_code(
        plot_project_code=plot_project_code,
        destination_prefix=destination_prefix,
    )
    if not project_code:
        return

    try:
        refresh_dim_loc_schema_cache()
        with engine.begin() as conn:
            stats = backfill_bt_csv_loc_ids(conn, project_code=project_code)
        logger.info(
            "bt_loc_id_backfill_done project=%s linked_trans_ids=%d linked_rows=%d unresolved_trans_ids=%d",
            project_code,
            stats["linked_trans_ids"],
            stats["linked_rows"],
            stats["unresolved_trans_ids"],
        )
    except Exception:
        logger.exception("bt_loc_id_backfill_failed project=%s", project_code)


def _dim_loc_update_sets(
    *,
    location_index: str,
    ns: str,
    ew: str,
    city: str | None,
    source_file: str | None,
    county: str | None = None,
    dim_payload: dict[str, Any] | None = None,
) -> tuple[list[str], dict[str, Any]]:
    """Build SET clause fragments for an existing dim_loc row (re-upload / overwrite)."""
    sets = ["loc_city = COALESCE(:city, loc_city)"]
    params: dict[str, Any] = {"city": city}
    if county:
        sets.append("loc_county = :county")
        params["county"] = county
    if ns:
        sets.append("loc_street_ns = :ns")
        params["ns"] = ns
    if ew:
        sets.append("loc_street_ew = :ew")
        params["ew"] = ew
    if _dim_loc_has("loc_index"):
        sets.append("loc_index = :idx")
        params["idx"] = location_index
    if _dim_loc_has("modified_at"):
        sets.append("modified_at = NOW()")
    if _dim_loc_has("payload"):
        payload_body = dim_payload or {
            "location_index": location_index,
            "source": "locations_list",
            "source_file": source_file,
        }
        params["payload"] = json_dumps_db(payload_body)
        sets.append("payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)")
    return sets, params


def _upsert_location_meta(conn: Any, proj_id: str, location_number: str, detail_desc: str) -> None:
    """Insert or update Locations List overflow metadata (no duplicate detail_type rows)."""
    dtype = f"locations_list:{location_number}"
    row = conn.execute(
        text("""
            SELECT proj_dtls_id::text FROM tbl_proj_details
            WHERE proj_id = CAST(:pid AS uuid)
              AND detail_type = :dtype
            LIMIT 1
        """),
        {"pid": proj_id, "dtype": dtype},
    ).fetchone()
    if row:
        conn.execute(
            text("""
                UPDATE tbl_proj_details
                SET detail_desc = :desc
                WHERE proj_id = CAST(:pid AS uuid)
                  AND detail_type = :dtype
            """),
            {"pid": proj_id, "dtype": dtype, "desc": detail_desc},
        )
        return
    conn.execute(
        text("""
            INSERT INTO tbl_proj_details (proj_dtls_id, proj_id, detail_type, detail_desc)
            VALUES (gen_random_uuid(), CAST(:proj_id AS uuid), :dtype, :desc)
        """),
        {"proj_id": proj_id, "dtype": dtype, "desc": detail_desc},
    )


# ── Manual-count CSV → dim_job_trans + tbl_job_trans ─────────────────────────


def _delete_tbl_job_trans_for_trans(conn: Any, trans_id: str) -> int:
    """Remove interval rows (and linked trans_object rows) before replacing CSV data on re-upload."""
    result = conn.execute(
        text("DELETE FROM tbl_job_trans WHERE trans_id = CAST(:trans_id AS uuid)"),
        {"trans_id": trans_id},
    )
    return result.rowcount or 0


def _ensure_row_ids(batch: list[dict[str, Any]]) -> None:
    job_trans_store._ensure_bt_row_ids(batch)


def _insert_trans_object_batch(conn: Any, batch: list[dict[str, Any]]) -> None:
    if not batch:
        return
    _ensure_row_ids(batch)
    from app.services.trans_object_store import insert_trans_object_mappings

    insert_trans_object_mappings(conn, batch)


def _update_dim_job_trans_source(
    conn: Any,
    *,
    trans_id: str,
    proj_id: str,
    file_name: str,
    dim_payload: dict[str, Any],
    created_by: str | None = None,
) -> None:
    """Refresh dim_job_trans when the same CSV file is uploaded again."""
    conn.execute(
        text("""
            UPDATE dim_job_trans
            SET proj_id = CAST(:proj_id AS uuid),
                file_name = :file_name,
                parsing_method = 'dynamic_csv_interval_parser',
                parse_date = NOW(),
                payload = CAST(:payload AS jsonb),
                created_by = COALESCE(:created_by, created_by)
            WHERE trans_id = CAST(:trans_id AS uuid)
        """),
        {
            "trans_id": trans_id,
            "proj_id": proj_id,
            "file_name": file_name,
            "payload": json_dumps_db(dim_payload),
            "created_by": created_by,
        },
    )


def _insert_dim_job_trans_source(
    conn: Any,
    *,
    trans_id: str,
    proj_id: str,
    file_name: str,
    dim_payload: dict[str, Any],
    created_by: str | None = None,
) -> None:
    """One dim_job_trans row per uploaded CSV file (source_file metadata)."""
    conn.execute(
        text("""
            INSERT INTO dim_job_trans (
                trans_id, trans_type, proj_id, source,
                file_name, parsing_method, parse_date, payload, created_by
            ) VALUES (
                CAST(:trans_id AS uuid),
                'source_file',
                CAST(:proj_id AS uuid),
                'csv',
                :file_name,
                'dynamic_csv_interval_parser',
                NOW(),
                CAST(:payload AS jsonb),
                :created_by
            )
        """),
        {
            "trans_id": trans_id,
            "proj_id": proj_id,
            "file_name": file_name,
            "payload": json_dumps_db(dim_payload),
            "created_by": created_by,
        },
    )


def _build_csv_tbl_batch(
    conn: Any,
    *,
    trans_id: str,
    loc_id: str | None,
    data_rows: list[dict[str, Any]],
    object_name: str,
    created_by: str | None = None,
) -> list[dict[str, Any]]:
    """Build tbl_job_trans insert rows for a parsed manual-count CSV."""
    return job_trans_store.build_bt_csv_mappings(
        conn,
        trans_id=trans_id,
        loc_id=loc_id,
        rows=data_rows,
        object_name=object_name,
        created_by=created_by,
    )


@dataclass
class BtPlotBatchContext:
    """Shared caches for one /plot/bulk chunk (one project batch)."""

    trans_id_cache: dict[tuple[str, str], str | None] = field(default_factory=dict)


def _trans_id_cache_key(proj_id: str, object_name: str) -> tuple[str, str]:
    return (proj_id, logical_plot_object_name(object_name))


def _find_existing_trans_id_cached(
    conn: Any,
    proj_id: str,
    object_name: str,
    cache: dict[tuple[str, str], str | None] | None,
) -> str | None:
    key = _trans_id_cache_key(proj_id, object_name)
    if cache is not None and key in cache:
        return cache[key]
    found = _find_existing_trans_id_by_object(conn, proj_id, object_name)
    if cache is not None:
        cache[key] = found
    return found


def _find_existing_trans_id_by_object(conn: Any, proj_id: str, object_name: str) -> str | None:
    """Find the latest plot for the same project + logical GCS object path (newest created_at)."""
    norm_object = normalize_plot_object_name(object_name)
    logical_object = logical_plot_object_name(object_name)
    row = conn.execute(
        text(
            """
            SELECT trans_id::text
            FROM dim_job_trans
            WHERE proj_id = CAST(:pid AS uuid)
              AND source = 'csv'
              AND trans_type = 'source_file'
              AND (
                payload->>'object_name' = :obj
                OR payload->>'object_name' = :logical
                OR regexp_replace(payload->>'object_name', '\\(\\d+\\)(\\.[^.]+)$', '\\1') = :logical
              )
            ORDER BY created_at DESC
            LIMIT 1
            """
        ),
        {"pid": proj_id, "obj": norm_object, "logical": logical_object},
    ).fetchone()
    return row[0] if row else None


def _existing_csv_row_keys(conn: Any, trans_id: str) -> set[tuple[datetime, str]]:
    """Distinct (interval, movement) keys already stored for one plotted CSV."""
    movement_sql = sql_coalesce_movement()
    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT t.interval_start, t.payload, {movement_sql} AS movement
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
            """
        ),
        {"tid": trans_id},
    ).fetchall()
    keys: set[tuple[datetime, str]] = set()
    for interval_start, payload_raw, movement in rows:
        payload = _parse_row_payload(payload_raw)
        key = _interval_key_from_parts(payload, interval_start, movement)
        if key is not None:
            keys.add(key)
    return keys


def _filter_new_upload_rows(
    data_rows: list[UploadJobTrans],
    existing_keys: set[tuple[datetime, str]],
) -> list[UploadJobTrans]:
    out: list[UploadJobTrans] = []
    for row in data_rows:
        key = _interval_key_from_upload_row(row)
        if key is None or key not in existing_keys:
            out.append(row)
    return out


def find_csv_trans_id_by_object_for_project(
    conn: Any,
    *,
    project_code: str,
    object_name: str,
) -> str | None:
    """Resolve dim_job_trans.trans_id for one plotted CSV path under a project."""
    norm_object = normalize_plot_object_name(object_name)
    logical_object = logical_plot_object_name(object_name)
    row = conn.execute(
        text(
            """
            SELECT d.trans_id::text
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE p.project_code = :code
              AND d.source = 'csv'
              AND d.trans_type = 'source_file'
              AND (
                d.payload->>'object_name' = :obj
                OR d.payload->>'object_name' = :logical
                OR regexp_replace(d.payload->>'object_name', '\\(\\d+\\)(\\.[^.]+)$', '\\1') = :logical
              )
            ORDER BY d.created_at DESC
            LIMIT 1
            """
        ),
        {"code": project_code, "obj": norm_object, "logical": logical_object},
    ).fetchone()
    return row[0] if row else None

# ── Locations List Excel → dim_loc + tbl_proj_details ────────────────────────


def plot_locations_list(
    file_bytes: bytes,
    filename: str,
    destination_prefix: str,
    *,
    plot_project_code: str | None = None,
    created_by: str | None = None,
) -> dict:
    """Plot every location row to dim_loc; street overflow JSON to tbl_proj_details."""
    engine = get_engine()
    if engine is None:
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": "DB not configured"}

    suffix = Path(filename).suffix.lower()
    if suffix == ".xls" and not _HAS_XLRD:
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": "xlrd not installed"}
    if suffix != ".xls" and not _HAS_OPENPYXL:
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": "openpyxl not installed"}

    project_code, mismatch_warning = resolve_locations_list_project_code(
        filename,
        destination_prefix,
        plot_project_code=plot_project_code,
    )
    if mismatch_warning:
        logger.warning("locations_list_project_mismatch: %s", mismatch_warning)

    if not project_code:
        return {
            "plotted": False,
            "table": "dim_loc",
            "rows_inserted": 0,
            "skipped_reason": "Could not resolve project code from filename or upload path",
        }

    refresh_dim_loc_schema_cache()
    _warn_dim_loc_schema_once()

    try:
        parsed_rows = parse_locations_list_bytes(file_bytes, filename, project_code)
    except Exception as exc:
        logger.warning("Excel parse failed for %s: %s", filename, exc)
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": f"Parse error: {exc}"}

    if not parsed_rows:
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": "No data rows found in Excel"}

    try:
        with engine.begin() as conn:
            proj_id = _ensure_project(conn, project_code, created_by=created_by)
            dim_loc_rows = 0
            meta_inserted = 0
            skipped_no_streets = 0
            for result in parsed_rows:
                loc_num = result.get("location_number") or ""
                if not str(loc_num).strip():
                    continue

                fields = locations_result_to_dim_loc_fields(result)
                ns = (fields.get("loc_street_ns") or "").strip()
                ew = (fields.get("loc_street_ew") or "").strip()
                location_index = (
                    parse_locations_list_location_number(loc_num) or parse_location_index(loc_num) or str(loc_num).strip()
                )
                dim_payload = locations_dim_loc_payload(result, source_file=filename)

                _ensure_dim_loc_location_index(
                    conn,
                    proj_id=proj_id,
                    location_index=location_index,
                    ns=ns,
                    ew=ew,
                    city=fields.get("loc_city"),
                    county=fields.get("loc_county"),
                    source_file=filename,
                    dim_payload=dim_payload,
                    dedupe_by_index_only=True,
                )
                dim_loc_rows += 1

                if not ns and not ew:
                    skipped_no_streets += 1
                    continue

                _upsert_location_meta(
                    conn,
                    proj_id,
                    loc_num,
                    json_dumps_db(locations_result_payload(result)),
                )
                meta_inserted += 1

        if dim_loc_rows == 0:
            reason = (
                f"No rows with NS/EW street names ({skipped_no_streets} of {len(parsed_rows)} rows)"
                if skipped_no_streets
                else "No plottable location rows"
            )
            logger.warning("plot_locations_list: %s for %s (project=%s)", reason, filename, project_code)
            return {
                "plotted": False,
                "table": "dim_loc",
                "rows_inserted": 0,
                "skipped_reason": reason,
            }

        logger.info(
            "plot_locations_list: dim_loc=%d tbl_proj_details=%d for %s (project=%s)",
            dim_loc_rows,
            meta_inserted,
            filename,
            project_code,
        )
        return {
            "plotted": True,
            "table": "dim_loc",
            "rows_inserted": dim_loc_rows,
            "skipped_reason": mismatch_warning,
        }
    except Exception as exc:
        logger.exception("plot_locations_list DB error for %s", filename)
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": str(exc)}


def _atr_pin_payload_patch(pin: dict[str, Any], filename: str) -> dict[str, Any] | None:
    """Coordinates for an ATR pin. Keeps the row's own location_index and source_file."""
    lat = pin.get("lat")
    lng = pin.get("lng")
    if not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
        return None
    return {
        "lat": float(lat),
        "lng": float(lng),
        "source": "kmz",
        "study_type": "ATR",
        "atr_code": str(pin.get("location_index") or "").strip(),
        "kmz_name": pin.get("name") or "",
        "kmz_source_file": filename,
    }


def _plot_atr_pins_on_existing_locations(
    conn: Any,
    *,
    proj_id: str,
    pins: list[dict[str, Any]],
    filename: str,
) -> int:
    """Write ATR KMZ coordinates onto the project's own 001/002 rows (never creates a001).

    A pin whose number was not uploaded for this project is skipped.
    """
    updated = 0
    for pin in pins:
        patch = _atr_pin_payload_patch(pin, filename)
        index = parse_location_index(str(pin.get("location_index") or ""))
        if not patch or not index:
            continue
        loc_id = _find_loc_id_by_index(conn, proj_id, index)
        if not loc_id:
            continue
        modified = ", modified_at = NOW()" if _dim_loc_has("modified_at") else ""
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments are code-defined constants; values use bound params.
                "UPDATE dim_loc SET payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)"
                f"{modified} WHERE loc_id = CAST(:loc_id AS uuid)"
            ),
            {"payload": json_dumps_db(patch), "loc_id": loc_id},
        )
        updated += 1
    return updated


def plot_kmz_locations(
    file_bytes: bytes,
    filename: str,
    destination_prefix: str,
    *,
    plot_project_code: str | None = None,
    created_by: str | None = None,
    kmz_study: str | None = None,
) -> dict:
    """Plot KMZ/KML placemarks to dim_loc (loc_index + lat/lng in payload).

    TMC (default) writes 001. ATR puts its coordinates on the project's own 001 rows
    (flagged study_type ATR) and never creates an a001 row.
    """
    engine = get_engine()
    if engine is None:
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": "DB not configured"}

    project_code, mismatch_warning = resolve_locations_list_project_code(
        filename,
        destination_prefix,
        plot_project_code=plot_project_code,
    )
    if mismatch_warning:
        logger.warning("kmz_project_mismatch: %s", mismatch_warning)

    if not project_code:
        return {
            "plotted": False,
            "table": "dim_loc",
            "rows_inserted": 0,
            "skipped_reason": "Could not resolve project code from filename or upload path",
        }

    refresh_dim_loc_schema_cache()
    _warn_dim_loc_schema_once()

    try:
        placemarks = parse_kmz_or_kml_bytes(file_bytes, filename=filename)
    except Exception as exc:
        logger.warning("KMZ/KML parse failed for %s: %s", filename, exc)
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": f"Parse error: {exc}"}

    study = str(kmz_study or "TMC").strip().upper() or "TMC"
    pins = (
        atr_placemarks(placemarks, force_atr=True)
        if study == "ATR"
        else tmc_placemarks(placemarks)
    )
    study_label = "ATR" if study == "ATR" else "TMC"
    if not pins:
        return {
            "plotted": False,
            "table": "dim_loc",
            "rows_inserted": 0,
            "skipped_reason": f"No {study_label} point placemarks with a Loc index found in the KMZ/KML",
        }

    try:
        with engine.begin() as conn:
            proj_id = _ensure_project(conn, project_code, created_by=created_by)
            dim_loc_rows = 0
            if study == "ATR":
                pins_to_plot: list[dict[str, Any]] = []
                dim_loc_rows = _plot_atr_pins_on_existing_locations(
                    conn, proj_id=proj_id, pins=pins, filename=filename
                )
            else:
                pins_to_plot = pins
            for pin in pins_to_plot:
                location_index = str(pin.get("location_index") or "").strip()
                lat = pin.get("lat")
                lng = pin.get("lng")
                if not location_index or not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
                    continue
                dim_payload = {
                    "location_index": location_index,
                    "lat": float(lat),
                    "lng": float(lng),
                    "source": "kmz",
                    "study_type": study_label,
                    "kmz_name": pin.get("name") or "",
                    "source_file": filename,
                }
                _ensure_dim_loc_location_index(
                    conn,
                    proj_id=proj_id,
                    location_index=location_index,
                    ns="",
                    ew="",
                    city=None,
                    county=None,
                    source_file=filename,
                    dim_payload=dim_payload,
                    dedupe_by_index_only=True,
                )
                dim_loc_rows += 1

        if dim_loc_rows == 0:
            return {
                "plotted": False,
                "table": "dim_loc",
                "rows_inserted": 0,
                "skipped_reason": (
                    "No ATR pin matches a Location ID uploaded for this project"
                    if study == "ATR"
                    else f"No plottable {study_label} placemarks"
                ),
            }

        logger.info(
            "plot_kmz_locations: dim_loc=%d for %s (project=%s)",
            dim_loc_rows,
            filename,
            project_code,
        )
        return {
            "plotted": True,
            "table": "dim_loc",
            "rows_inserted": dim_loc_rows,
            "skipped_reason": mismatch_warning,
        }
    except Exception as exc:
        logger.exception("plot_kmz_locations DB error for %s", filename)
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": str(exc)}


def persist_csv_plot(
    conn: Any,
    *,
    header_meta: dict[str, Any],
    data_rows: list[UploadJobTrans],
    project_code: str,
    file_name: str,
    object_name: str,
    created_by: str | None = None,
    batch_ctx: BtPlotBatchContext | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Persist a parsed manual-count CSV: ensure project/loc, insert dim_job_trans,
    build tbl_job_trans row mappings (no tbl insert). DB-only; no file parsing."""
    proj_id = _ensure_project(conn, project_code, created_by=created_by)
    location_index = parse_manual_count_location_index(file_name, header_meta)
    loc_id = _ensure_loc_id_for_csv(
        conn,
        proj_id,
        location_index,
        source_file=file_name,
    )
    dim_payload = build_dim_csv_payload(
        header_meta=header_meta,
        interval_count=len(data_rows),
        object_name=object_name,
        project_code=project_code,
        interval_minutes=int(header_meta.get("interval_minutes") or DEFAULT_INTERVAL_MINUTES),
    )
    norm_object = normalize_plot_object_name(object_name)
    logical_object = logical_plot_object_name(object_name)
    is_gcs_append = norm_object != logical_object
    trans_cache = batch_ctx.trans_id_cache if batch_ctx else None
    prior_trans_id = _find_existing_trans_id_cached(conn, proj_id, object_name, trans_cache)

    replaced_existing = False
    appended_new_source = False
    prior_trans_id_out: str | None = None

    if prior_trans_id:
        # Re-upload always appends a new source and its fact rows.
        # Existing GCS objects and existing DB rows are left in place.
        trans_id = str(uuid.uuid4())
        appended_new_source = True
        prior_trans_id_out = prior_trans_id
        dim_payload["logical_object_name"] = logical_object
        dim_payload["prior_trans_id"] = prior_trans_id
        dim_payload["appended"] = True
        _insert_dim_job_trans_source(
            conn,
            trans_id=trans_id,
            proj_id=proj_id,
            file_name=file_name,
            dim_payload=dim_payload,
            created_by=created_by,
        )
    else:
        trans_id = str(uuid.uuid4())
        if is_gcs_append:
            dim_payload["logical_object_name"] = logical_object
        _insert_dim_job_trans_source(
            conn,
            trans_id=trans_id,
            proj_id=proj_id,
            file_name=file_name,
            dim_payload=dim_payload,
            created_by=created_by,
        )
    if location_index and not loc_id:
        logger.warning(
            "csv_loc_id_unresolved: project=%s location_index=%s file=%s",
            project_code,
            location_index,
            file_name,
        )
    batch = _build_csv_tbl_batch(
        conn,
        trans_id=trans_id,
        loc_id=loc_id,
        data_rows=[upload_to_bt_row(txn) for txn in data_rows],
        object_name=object_name,
        created_by=created_by,
    )
    if trans_cache is not None:
        trans_cache[_trans_id_cache_key(proj_id, object_name)] = trans_id
    return (
        {
            "plotted": True,
            "table": "tbl_job_trans",
            "rows_inserted": len(data_rows),
            "skipped_reason": None,
            "loc_id": loc_id,
            "location_index": location_index,
            "replaced_existing": replaced_existing,
            "appended_new_source": appended_new_source,
            "prior_trans_id": prior_trans_id_out,
            "trans_id": trans_id,
        },
        batch,
    )


_MAX_REPORTED_DUPLICATE_TIMES = 5


def _duplicate_time_lines_to_skip(duplicate_time_rows: list[dict[str, Any]]) -> set[int]:
    """Repeat rows only — the first row of each duplicated timestamp is still plotted."""
    skip: set[int] = set()
    for item in duplicate_time_rows:
        lines = [int(line) for line in (item.get("lines") or []) if line is not None]
        skip.update(lines[1:])
    return skip


def _drop_duplicate_time_rows(
    data_rows: list[UploadJobTrans],
    duplicate_lines: set[int],
) -> list[UploadJobTrans]:
    """Drop the repeat rows so the rest of the file still reaches the database."""
    kept: list[UploadJobTrans] = []
    for row in data_rows:
        payload = row.payload if isinstance(row.payload, dict) else {}
        try:
            source_line = int(payload.get("source_line"))
        except (TypeError, ValueError):
            kept.append(row)
            continue
        if source_line not in duplicate_lines:
            kept.append(row)
    return kept


def _duplicate_time_skip_detail(duplicate_time_rows: list[dict[str, Any]]) -> str:
    """Name every duplicated timestamp and the repeat lines that were left out."""
    parts: list[str] = []
    for item in duplicate_time_rows[:_MAX_REPORTED_DUPLICATE_TIMES]:
        time_label = str(item.get("time") or "").strip() or "TIME"
        repeats = [str(line) for line in (item.get("lines") or [])[1:]]
        parts.append(
            f'"{time_label}" repeated on line {", ".join(repeats)}'
            if repeats
            else f'"{time_label}"'
        )
    remaining = len(duplicate_time_rows) - len(parts)
    if remaining > 0:
        parts.append(f"+{remaining} more duplicate timestamp(s)")
    return "; ".join(parts)


def plot_csv_file_mappings(
    conn: Any,
    file_bytes: bytes,
    filename: str,
    object_name: str,
    destination_prefix: str,
    *,
    created_by: str | None = None,
    batch_ctx: BtPlotBatchContext | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """
    Parse CSV and insert dim_job_trans; return outcome + tbl_job_trans row mappings (no tbl insert).
    Thin wrapper: pure parse (parse_csv_for_plot) then DB persist (persist_csv_plot).
    Used by bulk plot to merge many files into one COPY.
    """
    file_name = Path(filename).name
    project_code, mismatch_warning = resolve_manual_count_project_code(
        filename, destination_prefix, file_label="CSV"
    )
    if mismatch_warning:
        logger.warning("csv_project_mismatch: %s", mismatch_warning)

    if not project_code:
        return (
            {
                "plotted": False,
                "table": "tbl_job_trans",
                "rows_inserted": 0,
                "skipped_reason": "Could not resolve project code from filename or upload path",
            },
            [],
        )

    duplicate_time_rows = find_duplicate_time_rows(file_bytes)
    duplicate_lines = _duplicate_time_lines_to_skip(duplicate_time_rows)

    try:
        header_meta, data_rows = parse_csv_transactions(
            file_bytes, object_name=object_name, filename=file_name
        )
    except Exception as exc:
        logger.warning("CSV parse failed for %s: %s", filename, exc)
        return (
            {
                "plotted": False,
                "table": "tbl_job_trans",
                "rows_inserted": 0,
                "skipped_reason": f"Parse error: {exc}",
            },
            [],
        )

    if duplicate_lines:
        data_rows = _drop_duplicate_time_rows(data_rows, duplicate_lines)

    if not data_rows:
        return (
            {
                "plotted": False,
                "table": "tbl_job_trans",
                "rows_inserted": 0,
                "skipped_reason": "No data rows parsed from CSV",
            },
            [],
        )

    outcome, batch = persist_csv_plot(
        conn,
        header_meta=header_meta,
        data_rows=data_rows,
        project_code=project_code,
        file_name=file_name,
        object_name=object_name,
        created_by=created_by,
        batch_ctx=batch_ctx,
    )
    if duplicate_time_rows:
        outcome["duplicate_rows_skipped"] = sorted(duplicate_lines)
        outcome["duplicate_time_detail"] = _duplicate_time_skip_detail(duplicate_time_rows)
    return outcome, batch
