"""Post-upload database plotting (ALG-Middleware-Suite parity).

Entry points (called from upload.py after GCS upload):
  plot_csv_file()         — all manual-count CSVs (Cars, Bikes, Peds, Trucks,
                            Buses, Duals, TTST, Class 1–13) → dim_job_trans +
                            tbl_job_trans only; does not create dim_loc
  plot_locations_list() — Locations List Excel → dim_loc + tbl_proj_details

Parsing lives in alg_parity.py; entry/exit mapping in job_trans_store.py.
"""
from __future__ import annotations

import csv
import hashlib
import importlib.util
import io
import json
import logging
import re
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.db import get_engine
from app.services.bt_upload_paths import normalize_plot_object_name
from app.services.alg_parity import (
    build_dim_csv_payload,
    locations_dim_loc_payload,
    locations_result_payload,
    locations_result_to_dim_loc_fields,
    parse_csv_for_plot,
    parse_locations_list_bytes,
    parse_location_index,
    parse_locations_list_location_number,
    parse_manual_count_location_index,
    prepare_csv_row_for_insert,
    resolve_locations_list_project_code,
    resolve_manual_count_project_code,
)
from app.services.vehicle_type_lookup import VehicleTypeResolver

logger = logging.getLogger(__name__)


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
    """Return dim_proj.proj_id; insert project row when missing."""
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
            SELECT CAST(:id AS uuid), :code, 'active', true, :created_by
            WHERE NOT EXISTS (SELECT 1 FROM dim_proj WHERE project_code = :code)
        """),
        {"id": new_id, "code": project_code, "created_by": created_by},
    )
    row = conn.execute(
        text("SELECT proj_id::text FROM dim_proj WHERE project_code = :code"),
        {"code": project_code},
    ).fetchone()
    return row[0] if row else new_id


def refresh_dim_loc_schema_cache() -> frozenset[str]:
    """Clear cached information_schema lookup (call after DB migrations)."""
    _dim_loc_column_names.cache_clear()
    return _dim_loc_column_names()


@lru_cache
def _dim_loc_column_names() -> frozenset[str]:
    engine = get_engine()
    if engine is None:
        return frozenset()
    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'dim_loc'
            """)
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
            "Run backend/scripts/migrate_dim_loc.sql on the database.",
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
                text(f"""
                    SELECT loc_id::text FROM dim_loc
                    WHERE proj_id = CAST(:pid AS uuid)
                      AND loc_index = :idx
                    {order_clause}
                    LIMIT 1
                """),
                {"pid": proj_id, "idx": idx},
            ).fetchone()
            if row:
                return row[0]

        if _dim_loc_has("payload"):
            row = conn.execute(
                text(f"""
                    SELECT loc_id::text FROM dim_loc
                    WHERE proj_id = CAST(:pid AS uuid)
                      AND payload->>'location_index' = :idx
                    {order_clause}
                    LIMIT 1
                """),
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
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),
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
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),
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
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),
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
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),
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
        params["payload"] = json.dumps(payload_body, default=str)

    conn.execute(
        text(f"INSERT INTO dim_loc ({', '.join(cols)}) VALUES ({', '.join(vals)})"),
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


def _ensure_loc_id_for_csv(
    conn: Any,
    proj_id: str,
    location_index: str | None,
    *,
    source_file: str,
) -> str | None:
    """
    Resolve dim_loc for any manual-count CSV (Cars, Bikes, Peds, Class, etc.).

    Lookup only — never inserts dim_loc. New dim_loc rows come only from
    plot_locations_list() (Locations List Excel). If no match, returns None and
    tbl_job_trans rows are stored with loc_id NULL.
    """
    if not location_index:
        return None
    normalized = parse_location_index(location_index) or location_index.strip()
    return _resolve_loc_id(conn, proj_id, normalized)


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
        params["payload"] = json.dumps(payload_body, default=str)
        sets.append("payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)")
    return sets, params


def _upsert_location_meta(conn: Any, proj_id: str, location_number: str, detail_desc: str) -> None:
    """Insert or update Locations List overflow metadata (no duplicate detail_type rows)."""
    dtype = f"locations_list:{location_number}"
    row = conn.execute(
        text("""
            SELECT id::text FROM tbl_proj_details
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
            INSERT INTO tbl_proj_details (id, proj_id, detail_type, detail_desc)
            VALUES (gen_random_uuid(), CAST(:proj_id AS uuid), :dtype, :desc)
        """),
        {"proj_id": proj_id, "dtype": dtype, "desc": detail_desc},
    )


# ── Manual-count CSV → dim_job_trans + tbl_job_trans ─────────────────────────


def _delete_tbl_job_trans_for_trans(conn: Any, trans_id: str) -> int:
    """Remove interval rows (and linked trans_object rows) before replacing CSV data on re-upload."""
    conn.execute(
        text("DELETE FROM tbl_trans_object WHERE trans_id = CAST(:trans_id AS uuid)"),
        {"trans_id": trans_id},
    )
    result = conn.execute(
        text("DELETE FROM tbl_job_trans WHERE trans_id = CAST(:trans_id AS uuid)"),
        {"trans_id": trans_id},
    )
    return result.rowcount or 0


def _ensure_row_ids(batch: list[dict[str, Any]]) -> None:
    for row in batch:
        if not row.get("id"):
            row["id"] = str(uuid.uuid4())
        row_id = str(row["id"])
        row.setdefault("trans_object_id", row_id)
        row.setdefault("job_trans_id", row_id)


def _insert_trans_object_batch(conn: Any, batch: list[dict[str, Any]]) -> None:
    """Insert movement/count rows into tbl_trans_object after tbl_job_trans (dual-write)."""
    if not batch:
        return
    _ensure_row_ids(batch)
    inserted = _copy_trans_object_csv_batch(conn, batch)
    if inserted == len(batch):
        return
    conn.execute(
        text("""
            INSERT INTO tbl_trans_object (
                trans_object_id, trans_id, job_trans_id, entry_name, exit_name, movement, types, vehicle_type_id, count_value, speed
            ) VALUES (
                CAST(:trans_object_id AS uuid),
                CAST(:trans_id AS uuid),
                CAST(:job_trans_id AS uuid),
                :entry_name,
                :exit_name,
                :movement,
                :types,
                CAST(:vehicle_type_id AS uuid),
                :count_value,
                :speed
            )
        """),
        batch,
    )


def _copy_trans_object_csv_batch(conn: Any, batch: list[dict[str, Any]]) -> int:
    """Fast path: PostgreSQL COPY for tbl_trans_object rows."""
    if not batch:
        return 0
    raw_conn = getattr(conn, "connection", None)
    if raw_conn is not None:
        raw_conn = raw_conn.connection
    if raw_conn is None or not hasattr(raw_conn, "cursor"):
        return 0

    copy_sql = (
        "COPY tbl_trans_object "
        "(trans_object_id, trans_id, job_trans_id, entry_name, exit_name, movement, types, vehicle_type_id, count_value, speed) "
        "FROM STDIN WITH (FORMAT csv, NULL '', QUOTE '\"', ESCAPE '\"')"
    )
    inserted = 0
    for start in range(0, len(batch), _BT_CSV_COPY_CHUNK_SIZE):
        chunk = batch[start : start + _BT_CSV_COPY_CHUNK_SIZE]
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        for row in chunk:
            writer.writerow(
                [
                    str(row["trans_object_id"]),
                    str(row["trans_id"]),
                    str(row["job_trans_id"]),
                    row.get("entry_name") or "",
                    row.get("exit_name") or "",
                    row.get("movement") or "",
                    row.get("types") or "",
                    str(row["vehicle_type_id"]) if row.get("vehicle_type_id") else "",
                    row.get("count_value") if row.get("count_value") is not None else "",
                    row.get("speed") if row.get("speed") is not None else "",
                ]
            )
        buffer.seek(0)
        cursor = raw_conn.cursor()
        try:
            cursor.copy_expert(copy_sql, buffer)
        finally:
            cursor.close()
        inserted += len(chunk)
    return inserted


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
            "payload": json.dumps(dim_payload, default=str),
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
                id, trans_id, trans_type, proj_id, source,
                file_name, parsing_method, parse_date, payload, created_by
            ) VALUES (
                gen_random_uuid(),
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
            "payload": json.dumps(dim_payload, default=str),
            "created_by": created_by,
        },
    )


_BT_CSV_COPY_CHUNK_SIZE = 5000


def _insert_tbl_job_trans_batch(
    conn: Any,
    batch: list[dict[str, Any]],
) -> None:
    """Bulk insert interval/movement rows built by _build_csv_tbl_batch."""
    if not batch:
        return
    _ensure_row_ids(batch)
    inserted = _copy_tbl_job_trans_csv_batch(conn, batch)
    if inserted == len(batch):
        _insert_trans_object_batch(conn, batch)
        return
    conn.execute(
        text("""
            INSERT INTO tbl_job_trans (
                id, trans_id, loc_id, sequence_index,
                start_frame, end_frame,
                interval_start, payload, created_by
            ) VALUES (
                CAST(:id AS uuid),
                CAST(:trans_id AS uuid),
                CAST(:loc_id AS uuid),
                :seq_idx,
                :start_frame,
                :end_frame,
                :interval_start,
                CAST(:payload AS jsonb),
                :created_by
            )
        """),
        batch,
    )
    _insert_trans_object_batch(conn, batch)


def _copy_tbl_job_trans_csv_batch(conn: Any, batch: list[dict[str, Any]]) -> int:
    """Fast path: PostgreSQL COPY for manual-count CSV interval rows."""
    if not batch:
        return 0
    raw_conn = getattr(conn, "connection", None)
    if raw_conn is not None:
        raw_conn = raw_conn.connection
    if raw_conn is None or not hasattr(raw_conn, "cursor"):
        return 0

    copy_sql = (
        "COPY tbl_job_trans "
        "(id, trans_id, loc_id, created_by, sequence_index, "
        "start_frame, end_frame, interval_start, payload) "
        "FROM STDIN WITH (FORMAT csv, NULL '', QUOTE '\"', ESCAPE '\"')"
    )
    inserted = 0
    for start in range(0, len(batch), _BT_CSV_COPY_CHUNK_SIZE):
        chunk = batch[start : start + _BT_CSV_COPY_CHUNK_SIZE]
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        for row in chunk:
            interval_start = row.get("interval_start")
            writer.writerow(
                [
                    str(row["id"]),
                    str(row["trans_id"]),
                    str(row["loc_id"]) if row.get("loc_id") else "",
                    row.get("created_by") or "",
                    row.get("seq_idx"),
                    row.get("start_frame") if row.get("start_frame") is not None else "",
                    row.get("end_frame") if row.get("end_frame") is not None else "",
                    interval_start.isoformat() if interval_start else "",
                    row.get("payload") or "",
                ]
            )
        buffer.seek(0)
        cursor = raw_conn.cursor()
        try:
            cursor.copy_expert(copy_sql, buffer)
        finally:
            cursor.close()
        inserted += len(chunk)
    return inserted


def _find_existing_trans_id_by_object(conn: Any, proj_id: str, object_name: str) -> str | None:
    """Find the latest plot for the same project + GCS object path (newest created_at)."""
    norm_object = normalize_plot_object_name(object_name)
    row = conn.execute(
        text(
            """
            SELECT trans_id::text
            FROM dim_job_trans
            WHERE proj_id = CAST(:pid AS uuid)
              AND source = 'csv'
              AND trans_type = 'source_file'
              AND payload->>'object_name' = :obj
            ORDER BY created_at DESC
            LIMIT 1
            """
        ),
        {"pid": proj_id, "obj": norm_object},
    ).fetchone()
    return row[0] if row else None


def find_csv_trans_id_by_object_for_project(
    conn: Any,
    *,
    project_code: str,
    object_name: str,
) -> str | None:
    """Resolve dim_job_trans.trans_id for one plotted CSV path under a project."""
    norm_object = normalize_plot_object_name(object_name)
    row = conn.execute(
        text(
            """
            SELECT d.trans_id::text
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE p.project_code = :code
              AND d.source = 'csv'
              AND d.trans_type = 'source_file'
              AND d.payload->>'object_name' = :obj
            ORDER BY d.created_at DESC
            LIMIT 1
            """
        ),
        {"code": project_code, "obj": norm_object},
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
                    json.dumps(locations_result_payload(result), default=str),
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
    type_resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    type_resolver.set_default_from_object_name(object_name)
    batch: list[dict[str, Any]] = []
    for idx, raw_row in enumerate(data_rows):
        # Resolve BT-CARS / BT-BIKES / … then apply TMC entry/exit compass mapping.
        row_types, vehicle_type_id = type_resolver.resolve(raw_row, object_name=object_name)
        row = prepare_csv_row_for_insert(
            raw_row, resolved_types=row_types, object_name=object_name
        )
        batch.append(
            {
                "trans_id": trans_id,
                "loc_id": loc_id,
                "vehicle_type_id": vehicle_type_id,
                "seq_idx": idx,
                "start_frame": row.get("start_frame"),
                "end_frame": row.get("end_frame"),
                "entry_name": row.get("entry_name"),
                "exit_name": row.get("exit_name"),
                "types": json.dumps(row_types) if row_types else None,
                "interval_start": row.get("interval_start"),
                "movement": row.get("movement") or _movement(row.get("entry_name"), row.get("exit_name")),
                "count_value": row.get("count_value"),
                "payload": json.dumps(row.get("payload"), default=str) if row.get("payload") else None,
                "created_by": created_by,
            }
        )
    return batch


def plot_csv_file_mappings(
    conn: Any,
    file_bytes: bytes,
    filename: str,
    object_name: str,
    destination_prefix: str,
    *,
    created_by: str | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """
    Parse CSV and insert dim_job_trans; return outcome + tbl_job_trans row mappings (no tbl insert).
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

    try:
        header_meta, data_rows = parse_csv_for_plot(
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
    )
    trans_id = str(uuid.uuid4())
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
        data_rows=data_rows,
        object_name=object_name,
        created_by=created_by,
    )
    return (
        {
            "plotted": True,
            "table": "tbl_job_trans",
            "rows_inserted": len(data_rows),
            "skipped_reason": None,
            "loc_id": loc_id,
            "location_index": location_index,
            "replaced_existing": False,
            "appended_new_source": True,
            "trans_id": trans_id,
        },
        batch,
    )


def plot_csv_file(
    file_bytes: bytes,
    filename: str,
    object_name: str,
    destination_prefix: str,
    *,
    created_by: str | None = None,
) -> dict:
    """
    Downloaded CSV bytes → parse → dim_job_trans (file) + tbl_job_trans (intervals).

    Applies to every manual-count folder (Cars, Bikes, Peds, Trucks, Buses, Duals,
    TTST, Class 1–13). Links to dim_loc only when a Locations List row already exists;
    otherwise loc_id stays NULL.

    Each plot appends a new dim_job_trans source row and new tbl_job_trans interval rows.
    Re-upload of the same GCS object path does not delete prior database rows.
    Same filename in different folders (different object paths) each get their own trans_id.
    """
    engine = get_engine()
    if engine is None:
        return {"plotted": False, "table": "tbl_job_trans", "rows_inserted": 0, "skipped_reason": "DB not configured"}

    try:
        with engine.begin() as conn:
            outcome, batch = plot_csv_file_mappings(
                conn,
                file_bytes,
                filename,
                object_name,
                destination_prefix,
                created_by=created_by,
            )
            if batch:
                _insert_tbl_job_trans_batch(conn, batch)
        if outcome.get("plotted"):
            logger.info(
                "plot_csv_file: appended %d tbl_job_trans rows for %s (trans_id=%s loc_id=%s location_index=%s)",
                outcome.get("rows_inserted", 0),
                filename,
                outcome.get("trans_id"),
                outcome.get("loc_id"),
                outcome.get("location_index"),
            )
        return {k: v for k, v in outcome.items() if k != "trans_id"}
    except Exception as exc:
        logger.exception("plot_csv_file DB error for %s", filename)
        return {"plotted": False, "table": "tbl_job_trans", "rows_inserted": 0, "skipped_reason": str(exc)}
