"""Post-upload database plotting (ALG-Middleware-Suite parity).

Manual-count CSV      → dim_job_trans + tbl_job_trans (TRJ-shaped rows)
Locations List Excel  → dim_loc + tbl_proj_details (ALG metadata overflow)
"""
from __future__ import annotations

import json
import logging
import re
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.db import get_engine
from app.services.alg_parity import (
    build_dim_csv_payload,
    locations_result_payload,
    locations_result_to_dim_loc_fields,
    parse_csv_for_plot,
    parse_locations_list_bytes,
    parse_location_index,
    parse_manual_count_location_index,
    prepare_csv_row_for_insert,
    resolve_locations_list_project_code,
    resolve_manual_count_project_code,
)
from app.services.vehicle_type_lookup import VehicleTypeResolver

logger = logging.getLogger(__name__)

try:
    import openpyxl  # noqa: F401

    _HAS_OPENPYXL = True
except ImportError:
    _HAS_OPENPYXL = False

try:
    import xlrd  # noqa: F401

    _HAS_XLRD = True
except ImportError:
    _HAS_XLRD = False


def _ensure_project(conn: Any, project_code: str) -> str:
    row = conn.execute(
        text("SELECT proj_id::text FROM dim_proj WHERE project_code = :code"),
        {"code": project_code},
    ).fetchone()
    if row:
        return row[0]

    new_id = str(uuid.uuid4())
    conn.execute(
        text("""
            INSERT INTO dim_proj (proj_id, project_code, status, active_flag)
            SELECT CAST(:id AS uuid), :code, 'active', true
            WHERE NOT EXISTS (SELECT 1 FROM dim_proj WHERE project_code = :code)
        """),
        {"id": new_id, "code": project_code},
    )
    row = conn.execute(
        text("SELECT proj_id::text FROM dim_proj WHERE project_code = :code"),
        {"code": project_code},
    ).fetchone()
    return row[0] if row else new_id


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
    return column in _dim_loc_column_names()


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
    for idx in _location_index_lookup_values(location_index):
        if _dim_loc_has("loc_index"):
            row = conn.execute(
                text("""
                    SELECT loc_id::text FROM dim_loc
                    WHERE proj_id = CAST(:pid AS uuid)
                      AND loc_index = :idx
                    LIMIT 1
                """),
                {"pid": proj_id, "idx": idx},
            ).fetchone()
            if row:
                return row[0]

        if _dim_loc_has("payload"):
            row = conn.execute(
                text("""
                    SELECT loc_id::text FROM dim_loc
                    WHERE proj_id = CAST(:pid AS uuid)
                      AND payload->>'location_index' = :idx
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


def _ensure_dim_loc_location_index(
    conn: Any,
    *,
    proj_id: str,
    location_index: str,
    ns: str,
    ew: str,
    city: str | None,
    source_file: str | None = None,
) -> str | None:
    """Return dim_loc.loc_id; insert or backfill location index when the column exists."""
    loc_id = _find_loc_id_by_index(conn, proj_id, location_index)

    if loc_id:
        sets = ["loc_city = COALESCE(:city, loc_city)"]
        params: dict[str, Any] = {"loc_id": loc_id, "city": city}
        if _dim_loc_has("loc_index"):
            sets.append("loc_index = :idx")
            params["idx"] = location_index
        if _dim_loc_has("modified_at"):
            sets.append("modified_at = NOW()")
        if _dim_loc_has("payload"):
            params["payload"] = json.dumps(
                {"location_index": location_index, "source": "locations_list", "source_file": source_file},
                default=str,
            )
            sets.append("payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)")
        conn.execute(
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),
            params,
        )
        return loc_id

    loc_id = _find_loc_id_by_streets(conn, proj_id, ns, ew)
    if loc_id:
        sets = ["loc_city = COALESCE(:city, loc_city)"]
        params = {"loc_id": loc_id, "city": city}
        if _dim_loc_has("loc_index"):
            sets.append("loc_index = :idx")
            params["idx"] = location_index
        if _dim_loc_has("modified_at"):
            sets.append("modified_at = NOW()")
        if _dim_loc_has("payload"):
            params["payload"] = json.dumps(
                {"location_index": location_index, "source": "locations_list", "source_file": source_file},
                default=str,
            )
            sets.append("payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)")
        conn.execute(
            text(f"UPDATE dim_loc SET {', '.join(sets)} WHERE loc_id = CAST(:loc_id AS uuid)"),
            params,
        )
        return loc_id

    cols = ["loc_id", "proj_id", "loc_city", "loc_street_ns", "loc_street_ew"]
    vals = [
        "CAST(:loc_id AS uuid)",
        "CAST(:proj_id AS uuid)",
        ":city",
        ":ns",
        ":ew",
    ]
    params = {
        "loc_id": str(uuid.uuid4()),
        "proj_id": proj_id,
        "city": city,
        "ns": ns or None,
        "ew": ew or None,
    }
    if _dim_loc_has("loc_index"):
        cols.append("loc_index")
        vals.append(":idx")
        params["idx"] = location_index
    if _dim_loc_has("payload"):
        cols.append("payload")
        vals.append("CAST(:payload AS jsonb)")
        params["payload"] = json.dumps(
            {"location_index": location_index, "source": "locations_list", "source_file": source_file},
            default=str,
        )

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


def _ensure_loc_id_for_csv(
    conn: Any,
    proj_id: str,
    location_index: str | None,
    *,
    source_file: str,
) -> str | None:
    """Resolve dim_loc.loc_id for a CSV; create a minimal dim_loc row when missing."""
    if not location_index:
        return None
    normalized = parse_location_index(location_index) or location_index.strip()
    loc_id = _resolve_loc_id(conn, proj_id, normalized)
    if loc_id:
        return loc_id
    return _ensure_dim_loc_location_index(
        conn,
        proj_id=proj_id,
        location_index=normalized,
        ns="",
        ew="",
        city=None,
        source_file=source_file,
    )


def _location_meta_exists(conn: Any, proj_id: str, location_number: str) -> bool:
    row = conn.execute(
        text("""
            SELECT 1 FROM tbl_proj_details
            WHERE proj_id = CAST(:pid AS uuid)
              AND detail_type = :dtype
            LIMIT 1
        """),
        {"pid": proj_id, "dtype": f"locations_list:{location_number}"},
    ).fetchone()
    return row is not None


def _find_existing_trans_id(conn: Any, proj_id: str, file_name: str) -> str | None:
    row = conn.execute(
        text("""
            SELECT trans_id::text FROM dim_job_trans
            WHERE proj_id = CAST(:pid AS uuid)
              AND file_name = :fn
              AND source = 'csv'
              AND trans_type = 'source_file'
              AND payload->>'status' = 'downloaded'
            ORDER BY created_at DESC
            LIMIT 1
        """),
        {"pid": proj_id, "fn": file_name},
    ).fetchone()
    return row[0] if row else None


def plot_locations_list(
    file_bytes: bytes,
    filename: str,
    destination_prefix: str,
    *,
    plot_project_code: str | None = None,
) -> dict:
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

    try:
        parsed_rows = parse_locations_list_bytes(file_bytes, filename, project_code)
    except Exception as exc:
        logger.warning("Excel parse failed for %s: %s", filename, exc)
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": f"Parse error: {exc}"}

    if not parsed_rows:
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": "No data rows found in Excel"}

    try:
        with engine.begin() as conn:
            proj_id = _ensure_project(conn, project_code)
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
                location_index = parse_location_index(loc_num) or str(loc_num).strip()

                _ensure_dim_loc_location_index(
                    conn,
                    proj_id=proj_id,
                    location_index=location_index,
                    ns=ns,
                    ew=ew,
                    city=fields.get("loc_city"),
                    source_file=filename,
                )
                dim_loc_rows += 1

                if not ns and not ew:
                    skipped_no_streets += 1
                    continue

                if proj_id and _location_meta_exists(conn, proj_id, loc_num):
                    continue

                conn.execute(
                    text("""
                        INSERT INTO tbl_proj_details (id, proj_id, detail_type, detail_desc)
                        VALUES (gen_random_uuid(), CAST(:proj_id AS uuid), :dtype, :desc)
                    """),
                    {
                        "proj_id": proj_id,
                        "dtype": f"locations_list:{loc_num}",
                        "desc": json.dumps(locations_result_payload(result), default=str),
                    },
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


def _csv_plot_existing_trans(
    conn: Any,
    *,
    proj_id: str,
    project_code: str,
    file_name: str,
    trans_id: str,
) -> dict:
    """Skip or backfill when this CSV was plotted in a prior upload."""
    needs_loc = conn.execute(
        text("""
            SELECT EXISTS (
                SELECT 1 FROM tbl_job_trans
                WHERE trans_id = CAST(:trans_id AS uuid)
                  AND loc_id IS NULL
            )
        """),
        {"trans_id": trans_id},
    ).scalar()

    if not needs_loc:
        return {
            "plotted": False,
            "table": "tbl_job_trans",
            "rows_inserted": 0,
            "skipped_reason": f"Already plotted (trans_id={trans_id})",
        }

    location_index = parse_manual_count_location_index(file_name, None)
    loc_id = _ensure_loc_id_for_csv(
        conn,
        proj_id,
        location_index,
        source_file=file_name,
    )
    if not loc_id:
        return {
            "plotted": False,
            "table": "tbl_job_trans",
            "rows_inserted": 0,
            "skipped_reason": f"Already plotted (trans_id={trans_id})",
        }

    result = conn.execute(
        text("""
            UPDATE tbl_job_trans
            SET loc_id = CAST(:loc_id AS uuid)
            WHERE trans_id = CAST(:trans_id AS uuid)
              AND loc_id IS NULL
        """),
        {"loc_id": loc_id, "trans_id": trans_id},
    )
    updated = result.rowcount or 0
    if updated:
        logger.info(
            "plot_csv_file: backfilled loc_id on %d rows for %s (loc_id=%s index=%s)",
            updated,
            file_name,
            loc_id,
            location_index,
        )
        return {
            "plotted": True,
            "table": "tbl_job_trans",
            "rows_inserted": updated,
            "skipped_reason": None,
            "loc_id": loc_id,
            "location_index": location_index,
        }

    return {
        "plotted": False,
        "table": "tbl_job_trans",
        "rows_inserted": 0,
        "skipped_reason": f"Already plotted (trans_id={trans_id})",
    }


def csv_plot_preflight(filename: str, destination_prefix: str) -> dict | None:
    """
    Fast path for re-uploads: skip GCS download when CSV is already in the DB.

    Returns a plot result dict when no file bytes are needed; None to run full plot.
    """
    engine = get_engine()
    if engine is None:
        return None

    file_name = Path(filename).name
    project_code, mismatch_warning = resolve_manual_count_project_code(
        filename, destination_prefix, file_label="CSV"
    )
    if mismatch_warning:
        logger.warning("csv_project_mismatch: %s", mismatch_warning)
    if not project_code:
        return None

    with engine.begin() as conn:
        proj_id = _ensure_project(conn, project_code)
        if not proj_id:
            return None
        existing = _find_existing_trans_id(conn, proj_id, file_name)
        if not existing:
            return None
        return _csv_plot_existing_trans(
            conn,
            proj_id=proj_id,
            project_code=project_code,
            file_name=file_name,
            trans_id=existing,
        )


def plot_csv_file(
    file_bytes: bytes,
    filename: str,
    object_name: str,
    destination_prefix: str,
) -> dict:
    engine = get_engine()
    if engine is None:
        return {"plotted": False, "table": "tbl_job_trans", "rows_inserted": 0, "skipped_reason": "DB not configured"}

    file_name = Path(filename).name

    project_code, mismatch_warning = resolve_manual_count_project_code(
        filename, destination_prefix, file_label="CSV"
    )
    if mismatch_warning:
        logger.warning("csv_project_mismatch: %s", mismatch_warning)

    if not project_code:
        return {
            "plotted": False,
            "table": "tbl_job_trans",
            "rows_inserted": 0,
            "skipped_reason": "Could not resolve project code from filename or upload path",
        }

    try:
        with engine.begin() as conn:
            proj_id = _ensure_project(conn, project_code)

            if proj_id:
                existing = _find_existing_trans_id(conn, proj_id, file_name)
                if existing:
                    return _csv_plot_existing_trans(
                        conn,
                        proj_id=proj_id,
                        project_code=project_code,
                        file_name=file_name,
                        trans_id=existing,
                    )

        header_meta, data_rows = parse_csv_for_plot(
            file_bytes, object_name=object_name, filename=file_name
        )
    except Exception as exc:
        logger.warning("CSV parse failed for %s: %s", filename, exc)
        return {"plotted": False, "table": "tbl_job_trans", "rows_inserted": 0, "skipped_reason": f"Parse error: {exc}"}

    if not data_rows:
        return {
            "plotted": False,
            "table": "tbl_job_trans",
            "rows_inserted": 0,
            "skipped_reason": "No data rows parsed from CSV",
        }

    try:
        with engine.begin() as conn:
            proj_id = _ensure_project(conn, project_code)

            location_index = parse_manual_count_location_index(file_name, header_meta)
            loc_id = _ensure_loc_id_for_csv(
                conn,
                proj_id,
                location_index,
                source_file=file_name,
            )

            trans_id = str(uuid.uuid4())
            dim_payload = build_dim_csv_payload(
                header_meta=header_meta,
                interval_count=len(data_rows),
                object_name=object_name,
                project_code=project_code,
            )

            conn.execute(
                text("""
                    INSERT INTO dim_job_trans (
                        id, trans_id, trans_type, proj_id, source,
                        file_name, parsing_method, parse_date, payload
                    ) VALUES (
                        gen_random_uuid(),
                        CAST(:trans_id AS uuid),
                        'source_file',
                        CAST(:proj_id AS uuid),
                        'csv',
                        :file_name,
                        'dynamic_csv_interval_parser',
                        NOW(),
                        CAST(:payload AS jsonb)
                    )
                """),
                {
                    "trans_id": trans_id,
                    "proj_id": proj_id,
                    "file_name": file_name,
                    "payload": json.dumps(dim_payload, default=str),
                },
            )

            if location_index and not loc_id:
                logger.warning(
                    "csv_loc_id_unresolved: project=%s location_index=%s file=%s",
                    project_code,
                    location_index,
                    file_name,
                )

            type_resolver = VehicleTypeResolver(conn)
            type_resolver.set_default_from_object_name(object_name)

            batch = []
            for idx, raw_row in enumerate(data_rows):
                row = prepare_csv_row_for_insert(raw_row)
                row_types, vehicle_type_id = type_resolver.resolve(
                    row, object_name=object_name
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
                        "movement": row.get("movement"),
                        "count_value": row.get("count_value"),
                        "payload": json.dumps(row.get("payload"), default=str) if row.get("payload") else None,
                    }
                )

            conn.execute(
                text("""
                    INSERT INTO tbl_job_trans (
                        id, trans_id, loc_id, vehicle_type_id, sequence_index,
                        start_frame, end_frame,
                        entry_name, exit_name, types,
                        interval_start, movement, count_value, payload
                    ) VALUES (
                        gen_random_uuid(),
                        CAST(:trans_id AS uuid),
                        CAST(:loc_id AS uuid),
                        CAST(:vehicle_type_id AS uuid),
                        :seq_idx,
                        :start_frame,
                        :end_frame,
                        :entry_name,
                        :exit_name,
                        CAST(:types AS jsonb),
                        :interval_start,
                        :movement,
                        :count_value,
                        CAST(:payload AS jsonb)
                    )
                """),
                batch,
            )

        logger.info(
            "plot_csv_file: inserted %d tbl_job_trans rows for %s (loc_id=%s location_index=%s)",
            len(data_rows),
            filename,
            loc_id,
            location_index,
        )
        return {
            "plotted": True,
            "table": "tbl_job_trans",
            "rows_inserted": len(data_rows),
            "skipped_reason": None,
            "loc_id": loc_id,
            "location_index": location_index,
        }
    except Exception as exc:
        logger.exception("plot_csv_file DB error for %s", filename)
        return {"plotted": False, "table": "tbl_job_trans", "rows_inserted": 0, "skipped_reason": str(exc)}
