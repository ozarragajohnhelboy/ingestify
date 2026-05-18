"""Post-upload database plotting (ALG-Middleware-Suite parity).

Manual-count CSV      → dim_job_trans + tbl_job_trans (TRJ-shaped rows)
Locations List Excel  → dim_loc + tbl_proj_details (ALG metadata overflow)
"""
from __future__ import annotations

import json
import logging
import uuid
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


def _loc_exists(conn: Any, proj_id: str, ns: str, ew: str) -> bool:
    row = conn.execute(
        text("""
            SELECT 1 FROM dim_loc
            WHERE proj_id = CAST(:pid AS uuid)
              AND COALESCE(loc_street_ns, '') = COALESCE(:ns, '')
              AND COALESCE(loc_street_ew, '') = COALESCE(:ew, '')
            LIMIT 1
        """),
        {"pid": proj_id, "ns": ns, "ew": ew},
    ).fetchone()
    return row is not None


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
        filename, destination_prefix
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
            inserted = 0
            for result in parsed_rows:
                loc_num = result.get("location_number") or ""
                if proj_id and _location_meta_exists(conn, proj_id, loc_num):
                    continue

                fields = locations_result_to_dim_loc_fields(result)
                ns = (fields.get("loc_street_ns") or "").strip()
                ew = (fields.get("loc_street_ew") or "").strip()
                if not ns and not ew:
                    continue

                if not _loc_exists(conn, proj_id, ns, ew):
                    conn.execute(
                        text("""
                            INSERT INTO dim_loc (loc_id, proj_id, loc_city, loc_street_ns, loc_street_ew)
                            VALUES (
                                gen_random_uuid(),
                                CAST(:proj_id AS uuid),
                                :city,
                                :ns,
                                :ew
                            )
                        """),
                        {
                            "proj_id": proj_id,
                            "city": fields.get("loc_city"),
                            "ns": ns or None,
                            "ew": ew or None,
                        },
                    )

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
                inserted += 1

        logger.info("plot_locations_list: plotted %d location rows for %s", inserted, filename)
        return {"plotted": True, "table": "dim_loc", "rows_inserted": inserted, "skipped_reason": None}
    except Exception as exc:
        logger.exception("plot_locations_list DB error for %s", filename)
        return {"plotted": False, "table": "dim_loc", "rows_inserted": 0, "skipped_reason": str(exc)}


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

    try:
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
                    return {
                        "plotted": False,
                        "table": "tbl_job_trans",
                        "rows_inserted": 0,
                        "skipped_reason": f"Already plotted (trans_id={existing})",
                    }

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
                        NULL,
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

        logger.info("plot_csv_file: inserted %d tbl_job_trans rows for %s", len(data_rows), filename)
        return {"plotted": True, "table": "tbl_job_trans", "rows_inserted": len(data_rows), "skipped_reason": None}
    except Exception as exc:
        logger.exception("plot_csv_file DB error for %s", filename)
        return {"plotted": False, "table": "tbl_job_trans", "rows_inserted": 0, "skipped_reason": str(exc)}
