from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from ipaddress import ip_address
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import text as sa_text
from sqlalchemy.engine import make_url

from app.config import get_settings
from app.db import get_engine
from app.bt.bt_all_flow_edits import load_all_flow_saved_edits, save_all_flow_edits
from app.bt.bt_all_flow_state import load_all_flow_state, upsert_all_flow_state
from app.bt.bt_data_visual import catalog_project_count_dates
from app.bt.bt_paths import normalize_plot_object_name
from app.count_data.lookups import normalize_location_index
from app.services.ad_identity import resolve_request_created_by
from app.services.location_index import (
    filename_matches_loc_index,
    sql_filename_matches_loc_index,
    sql_location_index_equals,
    sql_path_contains_project_location,
)
from app.metrocount.mc_parse import extract_mc_loc_index_from_filename
from app.text_chars import normalize_created_by
from app.trj.alg_saved_report import fetch_project_saved_alg_report
from app.trj.trj_atr_flow import fetch_project_atr_files
from app.trj.trj_validate import fetch_trj_analytics_rows, validate_latest_trj_job_trans
from app.deliverable.deliv_analytics import fetch_deliverable_analytics_rows, row_kind, worksheets_for_rows
from app.metrocount.mc_trans_object import fetch_metrocount_analytics_rows


def _sql_text(statement: str):
    """Build a SQLAlchemy text clause for static SQL with bound parameters only.

    Never interpolate untrusted input into ``statement`` — pass values via
    ``conn.execute(..., params)`` bind maps instead.
    """
    # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text
    return sa_text(statement)  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.

router = APIRouter(prefix="/api/ops", tags=["ops"])
settings = get_settings()
_ANALYTICS_EXPLORER_FILE_LIMIT = 5000
_ANALYTICS_EXPLORER_RECENT_FILE_LIMIT = 60


class AppInfoResponse(BaseModel):
    database_configured: bool
    database_label: str
    database_ip_suffix: str | None = None
    database_host: str | None = None
    database_port: int | None = None
    database_name: str | None = None
    database_driver: str | None = None


class AnalyticsSearchRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    include_all_locations: bool = False
    include_all_direction_files: bool = False
    # "raw" = MC/TRJ/BT source files; "deliverable" = final deliverable facts only.
    source_scope: Literal["raw", "deliverable"] = "raw"


class AnalyticsSearchResponse(BaseModel):
    project_id: str
    location_id: str
    available_upload_types: list[str]
    available_sources: list[str]
    metrocount: dict[str, Any]
    trj: dict[str, Any]
    bt: dict[str, Any]
    deliverable: dict[str, Any] = Field(default_factory=dict)


def _is_local_host(host: str) -> bool:
    value = (host or "").strip().lower()
    if value in {"localhost", "host.docker.internal"}:
        return True
    try:
        parsed = ip_address(value)
    except ValueError:
        return False
    return parsed.is_loopback


def _database_label(*, host: str, database: str, username: str, secret_name: str) -> str:
    tokens = " ".join([host or "", database or "", username or "", secret_name or ""]).lower()
    if _is_local_host(host) or any(token in tokens for token in (" local", "localhost", " dev", "development")):
        return "Local"
    if any(token in tokens for token in ("uat", "staging", "stage", "test")):
        return "UAT"
    if any(token in tokens for token in ("prod", "production", "live")):
        return "Production"
    return "Configured"


def _ip_suffix(host: str) -> str | None:
    try:
        parsed = ip_address((host or "").strip())
    except ValueError:
        return None
    if parsed.version != 4:
        return None
    return str(int(str(parsed).rsplit(".", 1)[-1]))


def _mc_rows_for_trans(conn: Any, *, trans_id: str) -> list[dict[str, Any]]:
    return fetch_metrocount_analytics_rows(conn, trans_id=trans_id)


def _resolve_project_and_location(conn: Any, *, project_id: str, location_id: str) -> tuple[Any, str, Any, str]:
    project_row = conn.execute(
        _sql_text(
            """
            SELECT p.proj_id, p.project_code
            FROM dim_proj p
            WHERE LOWER(COALESCE(p.project_code, '')) = LOWER(:project_id)
            LIMIT 1
            """
        ),
        {"project_id": project_id},
    ).fetchone()
    if not project_row:
        raise HTTPException(status_code=404, detail=f"Project ID '{project_id}' was not found.")

    loc_eq = sql_location_index_equals("l.loc_index", param="location_id")
    payload_eq = sql_location_index_equals("l.payload->>'location_index'", param="location_id")
    location_row = conn.execute(
        _sql_text(
            f"""
            SELECT l.loc_id, l.loc_index
            FROM dim_loc l
            WHERE l.proj_id = :proj_id
              AND (
                {loc_eq}
                OR {payload_eq}
              )
            ORDER BY l.created_at ASC NULLS LAST, l.loc_id ASC
            LIMIT 1
            """
        ),
        {"proj_id": project_row[0], "location_id": location_id},
    ).fetchone()
    if not location_row:
        normalized = normalize_location_index(location_id) or location_id
        raise HTTPException(
            status_code=404,
            detail=f"Location ID '{normalized}' was not found for project '{project_id}'.",
        )

    return project_row[0], str(project_row[1]), location_row[0], str(location_row[1])


def _normalize_source(value: Any) -> str:
    return str(value or "").strip().lower()


def _sql_filename_matches_loc_index(column_sql: str) -> str:
    """SQL fragment: loc_index as filename token, including 1 ↔ 001 aliases."""
    return sql_filename_matches_loc_index(column_sql, param="loc_index")


def _sql_raw_source_location_match(*, extra_name_cols: tuple[str, ...] = ()) -> str:
    """Project-scoped location match for BT / MetroCount / TRJ source files.

    Uses ``proj_id`` first, then any ``dim_loc`` row for that project whose
    loc_index equals the search value or a numeric alias (``1`` / ``001``).
    """
    file_name_match = _sql_filename_matches_loc_index("d.file_name")
    extra = "".join(f" OR {_sql_filename_matches_loc_index(col)}" for col in extra_name_cols)
    loc_eq_payload = sql_location_index_equals("d.payload->>'loc_index'")
    loc_eq_dim = sql_location_index_equals("l.loc_index")
    return f"""(
      EXISTS (
        SELECT 1
        FROM tbl_job_trans t
        LEFT JOIN dim_loc l ON l.loc_id = t.loc_id
        WHERE t.trans_id = d.trans_id
          AND (
            t.loc_id = :loc_id
            OR (l.proj_id = :proj_id AND {loc_eq_dim})
          )
        LIMIT 1
      )
      OR {loc_eq_payload}
      OR {file_name_match}
      {extra}
    )"""


def _sql_deliverable_status_loaded(column_sql: str = "d.payload->>'status'") -> str:
    return f"UPPER(COALESCE(NULLIF({column_sql}, ''), 'LOADED')) = 'LOADED'"


def _sql_deliverable_location_scoped(*, file_name_col: str = "d.file_name") -> str:
    file_name_match = _sql_filename_matches_loc_index(file_name_col)
    loc_eq_dim = sql_location_index_equals("l.loc_index")
    loc_eq_payload = sql_location_index_equals("d.payload->>'loc_index'")
    return f"""(
      EXISTS (
        SELECT 1
        FROM tbl_deliv_job_trans dj
        LEFT JOIN dim_loc l ON l.loc_id = dj.loc_id
        WHERE dj.trans_id = d.trans_id
          AND (
            dj.loc_id = :loc_id
            OR (l.proj_id = :proj_id AND {loc_eq_dim})
          )
        LIMIT 1
      )
      OR {loc_eq_payload}
      OR {file_name_match}
    )"""


def _sql_deliverable_location_match(*, file_name_col: str = "d.file_name") -> str:
    scoped = _sql_deliverable_location_scoped(file_name_col=file_name_col)
    return f"(:include_all_locations = TRUE OR {scoped[1:-1]})"


def _available_upload_sources(
    conn: Any,
    *,
    proj_id: Any,
    project_code: str,
    loc_id: Any,
    loc_index: str,
) -> list[str]:
    raw_location_match = _sql_raw_source_location_match()
    trj_extra_loc = sql_location_index_equals("d.payload->'extra_params'->>'location_id'")
    trj_prefix_match = sql_path_contains_project_location(
        "d.payload->>'source_prefix'",
        project_param="project_code",
        loc_param="loc_index",
    )
    trj_file_path_match = sql_path_contains_project_location(
        "f.file_name",
        project_param="project_code",
        loc_param="loc_index",
    )
    trj_child_loc = sql_location_index_equals("l.loc_index")
    deliv_location_match = _sql_deliverable_location_scoped()
    deliv_status = _sql_deliverable_status_loaded()
    rows = conn.execute(
        _sql_text(
            f"""
            WITH source_file_sources AS (
              SELECT DISTINCT LOWER(COALESCE(d.source, '')) AS source
              FROM dim_job_trans d
              INNER JOIN dim_proj p ON p.proj_id = d.proj_id
              WHERE p.proj_id = :proj_id
                AND d.trans_type = 'source_file'
                AND (
                  (
                    d.source <> 'deliverable'
                    AND {raw_location_match}
                  )
                  OR (
                    d.source = 'deliverable'
                    AND {deliv_status}
                    AND EXISTS (
                      SELECT 1
                      FROM tbl_deliv_job_trans dj
                      WHERE dj.trans_id = d.trans_id
                      LIMIT 1
                    )
                    AND {deliv_location_match}
                  )
                )
            ),
            trj_run_sources AS (
              SELECT 'trj' AS source
              FROM dim_job_trans d
              WHERE d.proj_id = :proj_id
                AND d.trans_type = 'trj_ingest_run'
                AND d.source = 'trj_upload_app'
                AND COALESCE(d.payload->'extra_params'->>'project_id', :project_code) = :project_code
                AND (
                  d.payload->>'status' = 'completed'
                  OR EXISTS (
                    SELECT 1
                    FROM dim_job_trans f
                    JOIN tbl_job_trans t ON t.trans_id = f.trans_id
                    WHERE f.parent_trans_id = d.trans_id
                      AND f.trans_type = 'source_file'
                      AND f.source = 'trj'
                    LIMIT 1
                  )
                )
                AND (
                  {trj_extra_loc}
                  OR {trj_prefix_match}
                  OR EXISTS (
                    SELECT 1
                    FROM dim_job_trans f
                    JOIN tbl_job_trans t ON t.trans_id = f.trans_id
                    JOIN dim_loc l ON l.loc_id = t.loc_id
                    WHERE f.parent_trans_id = d.trans_id
                      AND f.trans_type = 'source_file'
                      AND f.source = 'trj'
                      AND (
                        t.loc_id = :loc_id
                        OR (l.proj_id = :proj_id AND {trj_child_loc})
                      )
                    LIMIT 1
                  )
                  OR EXISTS (
                    SELECT 1
                    FROM dim_job_trans f
                    WHERE f.parent_trans_id = d.trans_id
                      AND f.trans_type = 'source_file'
                      AND f.source = 'trj'
                      AND {trj_file_path_match}
                    LIMIT 1
                  )
                )
              LIMIT 1
            )
            SELECT DISTINCT source
            FROM (
              SELECT source FROM source_file_sources
              UNION ALL
              SELECT source FROM trj_run_sources
            ) sources
            WHERE source <> ''
            ORDER BY source
            """
        ),
        {
            "proj_id": proj_id,
            "project_code": project_code,
            "loc_id": loc_id,
            "loc_index": loc_index,
        },
    ).fetchall()
    return [source for (source,) in rows if source]


def merge_trj_validation_with_analytics(
    validation: dict[str, Any] | None,
    analytics: dict[str, Any] | None,
) -> dict[str, Any]:
    """Keep TRJ validation metadata and attach chart rows for large explorer runs.

    ``validate_latest_trj_job_trans`` omits per-file ``rows`` above 75 files or
    25k trajectories. The TRJ upload page then calls ``fetch_trj_analytics_rows``
    (aggregated mode). Analytics explorer must do the same, or a completed
    second-project upload looks empty even though ``dim_loc`` / facts exist.
    """
    payload = dict(validation or {})
    analytics_payload = analytics if isinstance(analytics, dict) else {}
    results = analytics_payload.get("results")
    if not isinstance(results, list):
        results = payload.get("results") if isinstance(payload.get("results"), list) else []
    merged = {
        **payload,
        "results": results,
        "analytics_rows_included": True,
        "analytics_mode": analytics_payload.get("analytics_mode") or payload.get("analytics_mode") or "aggregated",
    }
    if analytics_payload.get("files_checked") is not None:
        merged["files_checked"] = analytics_payload.get("files_checked")
    if analytics_payload.get("run_trans_id"):
        merged["run_trans_id"] = analytics_payload.get("run_trans_id")
    if analytics_payload.get("ok") or payload.get("ok"):
        merged["ok"] = True
    return merged


def _trj_dashboard_payload(*, project_code: str, location_id: str) -> dict[str, Any]:
    trj = validate_latest_trj_job_trans(project_code=project_code, location_id=location_id)
    if trj.get("analytics_rows_included") or not trj.get("run_trans_id"):
        return trj
    analytics = fetch_trj_analytics_rows(
        project_code=project_code,
        location_id=location_id,
        run_trans_id=str(trj.get("run_trans_id") or ""),
    )
    return merge_trj_validation_with_analytics(trj, analytics)


def _available_upload_types_from_sources(sources: list[str]) -> list[str]:
    source_set = {_normalize_source(source) for source in sources}
    upload_types: list[str] = []
    if source_set.intersection({"mc", "mc_txt", "mc_txt_api"}):
        upload_types.append("metrocount")
    if "trj" in source_set:
        upload_types.append("trj")
    if "csv" in source_set:
        upload_types.append("bt")
    if "deliverable" in source_set:
        upload_types.append("deliverable")
    return upload_types


def _metrocount_row_kind(rows: list[dict[str, Any]]) -> str:
    has_class_types = any(bool(row.get("types")) for row in rows)
    return "class" if has_class_types else "volume"


def _metrocount_dashboard_payload(
    *,
    proj_id: Any,
    loc_id: Any,
    loc_index: str,
    include_all_locations: bool = False,
    include_all_direction_files: bool = False,
) -> dict[str, Any]:
    engine = get_engine()
    if engine is None:
        return {"ok": False, "files": [], "error": "Database is not configured."}
    with engine.connect() as conn:
        location_match = _sql_raw_source_location_match()
        rows = conn.execute(
            _sql_text(
                f"""
                SELECT
                  d.trans_id::text,
                  d.file_name,
                  d.created_at,
                  COALESCE(
                    d.payload->'validation_report',
                    d.payload->'result'->'validation_report'
                  ) AS validation_report,
                  COALESCE(
                    NULLIF(d.payload->>'raw_text', ''),
                    NULLIF(d.payload->'result'->>'raw_text', ''),
                    NULLIF(d.payload->'result'->'meta'->>'raw_text', '')
                  ) AS raw_text,
                  COALESCE(
                    NULLIF(d.payload->>'loc_index', ''),
                    (
                      SELECT dl.loc_index
                      FROM tbl_job_trans t
                      JOIN dim_loc dl ON dl.loc_id = t.loc_id
                      WHERE t.trans_id = d.trans_id
                        AND dl.proj_id = :proj_id
                      LIMIT 1
                    )
                  ) AS resolved_loc_index
                FROM dim_job_trans d
                WHERE d.proj_id = :proj_id
                  AND d.trans_type = 'source_file'
                  AND d.source IN ('mc', 'mc_txt', 'mc_txt_api')
                  AND (
                    :include_all_locations = TRUE
                    OR {location_match}
                  )
                ORDER BY d.created_at DESC
                LIMIT :row_limit
                """
            ),
            {
                "proj_id": proj_id,
                "loc_id": loc_id,
                "loc_index": loc_index,
                "include_all_locations": include_all_locations,
                "row_limit": (
                    _ANALYTICS_EXPLORER_FILE_LIMIT
                    if include_all_locations or include_all_direction_files
                    else _ANALYTICS_EXPLORER_RECENT_FILE_LIMIT
                ),
            },
        ).fetchall()

        files: list[dict[str, Any]] = []
        latest_by_loc_and_kind: set[tuple[str, str]] = set()
        for trans_id, file_name, created_at, validation_report, raw_text, resolved_loc_index in rows:
            db_rows = _mc_rows_for_trans(conn, trans_id=str(trans_id))
            if not db_rows:
                continue
            kind = _metrocount_row_kind(db_rows)
            file_loc_index = (
                str(resolved_loc_index or "").strip()
                or extract_mc_loc_index_from_filename(str(file_name or ""))
                or ""
            )
            if include_all_locations and not include_all_direction_files:
                dedupe_key = (file_loc_index.lower(), kind)
                if dedupe_key in latest_by_loc_and_kind:
                    continue
                latest_by_loc_and_kind.add(dedupe_key)
            files.append(
                {
                    "trans_id": str(trans_id),
                    "file_name": str(file_name or ""),
                    "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
                    "loc_index": file_loc_index,
                    "kind": kind,
                    "validation_report": validation_report if isinstance(validation_report, dict) else None,
                    "raw_text": str(raw_text) if raw_text else None,
                    "rows": db_rows,
                }
            )
    return {
        "ok": True,
        "files": files,
        "source": "mc",
        "include_all_locations": include_all_locations,
    }


def _deliverable_dashboard_payload(
    *,
    proj_id: Any,
    loc_id: Any,
    loc_index: str,
    include_all_locations: bool = False,
) -> dict[str, Any]:
    engine = get_engine()
    if engine is None:
        return {"ok": False, "files": [], "error": "Database is not configured."}
    deliv_location_match = _sql_deliverable_location_match()
    deliv_status = _sql_deliverable_status_loaded()
    with engine.connect() as conn:
        rows = conn.execute(
            _sql_text(
                f"""
                SELECT
                  d.trans_id::text,
                  d.file_name,
                  d.created_at,
                  COALESCE(d.payload->>'deliverable_type', '') AS deliverable_type,
                  COALESCE(d.payload->'worksheets', '[]'::jsonb) AS worksheets,
                  COALESCE(
                    NULLIF(d.payload->>'loc_index', ''),
                    (
                      SELECT l.loc_index
                      FROM tbl_deliv_job_trans dj
                      JOIN dim_loc l ON l.loc_id = dj.loc_id
                      WHERE dj.trans_id = d.trans_id
                      ORDER BY dj.created_at ASC NULLS LAST, dj.job_txn_id ASC
                      LIMIT 1
                    ),
                    ''
                  ) AS resolved_loc_index
                FROM dim_job_trans d
                INNER JOIN dim_proj p ON p.proj_id = d.proj_id
                WHERE p.proj_id = :proj_id
                  AND d.trans_type = 'source_file'
                  AND d.source = 'deliverable'
                  AND {deliv_status}
                  AND {deliv_location_match}
                ORDER BY d.created_at DESC
                LIMIT :row_limit
                """
            ),
            {
                "proj_id": proj_id,
                "loc_id": loc_id,
                "loc_index": loc_index,
                "include_all_locations": include_all_locations,
                "row_limit": _ANALYTICS_EXPLORER_RECENT_FILE_LIMIT,
            },
        ).fetchall()

        files: list[dict[str, Any]] = []
        fetch_loc_id = None if include_all_locations else str(loc_id)
        for trans_id, file_name, created_at, deliverable_type, worksheets_raw, resolved_loc_index in rows:
            db_rows = fetch_deliverable_analytics_rows(
                conn,
                trans_id=str(trans_id),
                loc_id=fetch_loc_id,
                loc_index=loc_index,
            )
            payload_ws = worksheets_raw if isinstance(worksheets_raw, list) else []
            payload_ws = [str(ws).strip() for ws in payload_ws if str(ws or "").strip()]
            worksheets = worksheets_for_rows(db_rows, fallback=payload_ws)
            files.append(
                {
                    "trans_id": str(trans_id),
                    "file_name": str(file_name or ""),
                    "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
                    "deliv_type_name": str(deliverable_type or "").strip() or None,
                    "loc_index": str(resolved_loc_index or loc_index or "").strip(),
                    "worksheets": worksheets,
                    "kind": row_kind(db_rows),
                    "rows": db_rows,
                }
            )
    return {"ok": True, "files": files, "source": "deliverable"}


def _bt_plottable_source_file_versions(rows: list[tuple[Any, ...]]) -> list[dict[str, Any]]:
    """Every BT CSV source-file version (newest first) within the Flowed/csv-first scope."""
    versions: list[dict[str, Any]] = []
    seen_trans: set[str] = set()
    for row in rows:
        object_name = str(row[0] if row else "").strip()
        trans_id = str(row[1] if row and len(row) > 1 else "").strip()
        created_at = row[2] if row and len(row) > 2 else None
        if not object_name or not trans_id:
            continue
        normalized = normalize_plot_object_name(object_name)
        if not normalized.lower().endswith(".csv"):
            continue
        if trans_id in seen_trans:
            continue
        seen_trans.add(trans_id)
        versions.append({"object_name": normalized, "trans_id": trans_id, "created_at": created_at})

    from app.bt.bt_paths import filter_bt_scoped_csv_paths, is_bt_flowed_csv_path

    names = [version["object_name"] for version in versions]
    plottable = set(filter_bt_scoped_csv_paths(names))
    if plottable:
        return [version for version in versions if version["object_name"] in plottable]

    # Legacy / fixture paths under Flowed/csv that are not data-count basenames.
    flowed = [version for version in versions if is_bt_flowed_csv_path(version["object_name"])]
    return flowed or versions


def _bt_plottable_source_files(rows: list[tuple[Any, ...]]) -> list[tuple[str, str]]:
    """Deduplicate latest BT CSV source objects and apply Flowed/csv-first scope."""
    source_files: list[tuple[str, str]] = []
    seen: set[str] = set()
    for version in _bt_plottable_source_file_versions(rows):
        key = version["object_name"].lower()
        if key in seen:
            continue
        seen.add(key)
        source_files.append((version["object_name"], version["trans_id"]))
    return source_files


def _bt_plottable_object_names(rows: list[tuple[Any, ...]]) -> list[str]:
    return [object_name for object_name, _trans_id in _bt_plottable_source_files(rows)]


def _bt_dashboard_payload(
    *,
    project_code: str,
    proj_id: Any,
    loc_id: Any,
    loc_index: str,
    include_all_direction_files: bool = False,
) -> dict[str, Any]:
    engine = get_engine()
    if engine is None:
        return {"ok": False, "files": [], "error": "Database is not configured."}
    with engine.connect() as conn:
        location_match = _sql_raw_source_location_match(
            extra_name_cols=("d.payload->>'object_name'",)
        )
        rows = conn.execute(
            _sql_text(
                f"""
                SELECT
                  COALESCE(d.payload->>'object_name', d.file_name) AS object_name,
                  d.trans_id::text,
                  d.created_at
                FROM dim_job_trans d
                WHERE d.proj_id = :proj_id
                  AND d.source = 'csv'
                  AND d.trans_type = 'source_file'
                  AND {location_match}
                ORDER BY d.created_at DESC
                LIMIT :row_limit
                """
            ),
            {
                "proj_id": proj_id,
                "loc_id": loc_id,
                "loc_index": loc_index,
                "row_limit": (
                    _ANALYTICS_EXPLORER_FILE_LIMIT
                    if include_all_direction_files
                    else _ANALYTICS_EXPLORER_RECENT_FILE_LIMIT
                ),
            },
        ).fetchall()
    source_file_versions = _bt_plottable_source_file_versions(rows)
    if not source_file_versions:
        return {"ok": False, "files": [], "error": "No matching BT uploads found."}
    files_out: list[dict[str, Any]] = []
    for version in source_file_versions:
        object_name = str(version["object_name"] or "")
        created_at = version.get("created_at")
        files_out.append(
            {
                "object_name": object_name,
                "file_name": Path(object_name.replace("\\", "/")).name or object_name,
                "trans_id": str(version["trans_id"] or ""),
                "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
                "movements": [],
                "intervals": [],
                "series": {},
                "_stub": True,
            }
        )
    return {"ok": True, "project_code": project_code, "files": files_out}


def _bt_all_locations_payload(*, project_code: str, proj_id: Any) -> dict[str, Any]:
    """All BT CSV source files for a project — not scoped to one loc_index.

    Used by All Flow so map pins for every location (001, 002, …) have data even
    when the Analytics Explorer search was narrowed to a single location id.
    """
    engine = get_engine()
    if engine is None:
        return {"ok": False, "files": [], "error": "Database is not configured."}
    with engine.connect() as conn:
        rows = conn.execute(
            _sql_text(
                """
                SELECT
                  COALESCE(d.payload->>'object_name', d.file_name) AS object_name,
                  d.trans_id::text,
                  d.created_at
                FROM dim_job_trans d
                WHERE d.proj_id = :proj_id
                  AND d.source = 'csv'
                  AND d.trans_type = 'source_file'
                ORDER BY d.created_at DESC
                LIMIT :row_limit
                """
            ),
            {
                "proj_id": proj_id,
                "row_limit": _ANALYTICS_EXPLORER_FILE_LIMIT,
            },
        ).fetchall()
        source_file_versions = _bt_plottable_source_file_versions(rows)
        count_dates = catalog_project_count_dates(conn, source_file_versions)
    if not source_file_versions:
        return {"ok": False, "files": [], "error": "No matching BT uploads found."}
    files_out: list[dict[str, Any]] = []
    for version in source_file_versions:
        object_name = str(version["object_name"] or "")
        created_at = version.get("created_at")
        files_out.append(
            {
                "object_name": object_name,
                "file_name": Path(object_name.replace("\\", "/")).name or object_name,
                "trans_id": str(version["trans_id"] or ""),
                "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
                "movements": [],
                # Each file keeps its own timestamps. Copying the first file's
                # labels onto every stub made every loc look like the same date,
                # so All Flow summed duplicate-date files together.
                "intervals": [],
                "series": {},
                "_stub": True,
            }
        )
    return {
        "ok": True,
        "project_code": project_code,
        "files": files_out,
        "count_dates": count_dates,
    }


@router.get("/auth-status")
def auth_status() -> dict:
    """Public deploy check — which auth middleware is active (no secrets)."""
    method = (settings.auth_method or "proxy").strip().lower()
    return {
        "auth_method": method,
        "jwt_configured": bool((settings.jwt_secret or "").strip()),
        "ldap_configured": bool(
            (settings.ad_bind_user or "").strip() and (settings.ad_bind_password or "").strip()
        ),
    }


@router.get("/app-info", response_model=AppInfoResponse)
def read_app_info() -> AppInfoResponse:
    database_url = (settings.database_url or "").strip()
    if not database_url:
        return AppInfoResponse(
            database_configured=False,
            database_label="Not configured",
        )

    url = make_url(database_url)
    host = url.host or ""
    database = url.database or ""
    username = url.username or ""
    return AppInfoResponse(
        database_configured=True,
        database_label=_database_label(
            host=host,
            database=database,
            username=username,
            secret_name=settings.db_secret_name,
        ),
        database_ip_suffix=_ip_suffix(host),
        database_host=host or None,
        database_port=url.port,
        database_name=database or None,
        database_driver=url.drivername,
    )


@router.post("/analytics-search", response_model=AnalyticsSearchResponse)
def search_analytics_dashboard(body: AnalyticsSearchRequest) -> AnalyticsSearchResponse:
    project_id = str(body.project_id or "").strip()
    location_id = str(body.location_id or "").strip()
    include_all_locations = bool(body.include_all_locations)
    include_all_direction_files = bool(body.include_all_direction_files)
    source_scope = "deliverable" if str(body.source_scope or "").strip().lower() == "deliverable" else "raw"
    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    with engine.connect() as conn:
        proj_id, project_code, loc_id, loc_index = _resolve_project_and_location(
            conn, project_id=project_id, location_id=location_id
        )
        available_sources = _available_upload_sources(
            conn,
            proj_id=proj_id,
            project_code=project_code,
            loc_id=loc_id,
            loc_index=loc_index,
        )

    if source_scope == "deliverable":
        available_sources = [s for s in available_sources if _normalize_source(s) == "deliverable"]
    else:
        available_sources = [s for s in available_sources if _normalize_source(s) != "deliverable"]

    available_upload_types = _available_upload_types_from_sources(available_sources)

    empty_raw = {"ok": False, "files": [], "results": [], "error": "Raw-file analytics are not included in deliverable search."}
    empty_deliv = {"ok": False, "files": [], "error": "Deliverable analytics are not included in raw-file search."}

    trj: dict[str, Any]
    metrocount: dict[str, Any]
    bt: dict[str, Any]
    deliverable: dict[str, Any]

    def _load_trj() -> dict[str, Any]:
        if source_scope != "raw" or "trj" not in available_upload_types:
            return {**empty_raw, "results": []} if source_scope != "raw" else {
                "ok": False,
                "results": [],
                "error": "No TRJ source data found for this project/location.",
            }
        try:
            return _trj_dashboard_payload(project_code=project_code, location_id=loc_index)
        except Exception as exc:
            return {"ok": False, "results": [], "error": f"TRJ analytics lookup failed: {exc}"}

    def _load_metrocount() -> dict[str, Any]:
        if source_scope != "raw" or "metrocount" not in available_upload_types:
            return {k: empty_raw[k] for k in ("ok", "files", "error")} if source_scope != "raw" else {
                "ok": False,
                "files": [],
                "error": "No Metrocount source data found for this project/location.",
            }
        try:
            return _metrocount_dashboard_payload(
                proj_id=proj_id,
                loc_id=loc_id,
                loc_index=loc_index,
                include_all_locations=include_all_locations,
                include_all_direction_files=include_all_direction_files,
            )
        except Exception as exc:
            return {"ok": False, "files": [], "error": f"Metrocount analytics lookup failed: {exc}"}

    def _load_bt() -> dict[str, Any]:
        if source_scope != "raw" or "bt" not in available_upload_types:
            return {k: empty_raw[k] for k in ("ok", "files", "error")} if source_scope != "raw" else {
                "ok": False,
                "files": [],
                "error": "No BT CSV source data found for this project/location.",
            }
        try:
            return _bt_dashboard_payload(
                project_code=project_code,
                proj_id=proj_id,
                loc_id=loc_id,
                loc_index=loc_index,
                include_all_direction_files=include_all_direction_files,
            )
        except Exception as exc:
            return {"ok": False, "files": [], "error": f"BT analytics lookup failed: {exc}"}

    def _load_deliverable() -> dict[str, Any]:
        if source_scope != "deliverable" or "deliverable" not in available_upload_types:
            return empty_deliv if source_scope == "raw" else {
                "ok": False,
                "files": [],
                "error": "No deliverable source data found for this project/location.",
            }
        try:
            return _deliverable_dashboard_payload(
                proj_id=proj_id,
                loc_id=loc_id,
                loc_index=loc_index,
                include_all_locations=include_all_locations,
            )
        except Exception as exc:
            return {"ok": False, "files": [], "error": f"Deliverable analytics lookup failed: {exc}"}

    with ThreadPoolExecutor(max_workers=4) as pool:
        fut_trj = pool.submit(_load_trj)
        fut_mc = pool.submit(_load_metrocount)
        fut_bt = pool.submit(_load_bt)
        fut_dlv = pool.submit(_load_deliverable)
        trj = fut_trj.result()
        metrocount = fut_mc.result()
        bt = fut_bt.result()
        deliverable = fut_dlv.result()

    return AnalyticsSearchResponse(
        project_id=project_code,
        location_id=loc_index,
        available_upload_types=available_upload_types,
        available_sources=available_sources,
        trj=trj,
        metrocount=metrocount,
        bt=bt,
        deliverable=deliverable,
    )


class ProjectLocationRow(BaseModel):
    loc_id: str
    loc_index: str
    loc_city: str | None = None
    loc_county: str | None = None
    loc_street_ns: str | None = None
    loc_street_ew: str | None = None
    address_label: str
    geocode_query: str
    lat: float | None = None
    lng: float | None = None
    pin_source: str | None = None
    pin_study: str | None = None


class ProjectLocationsResponse(BaseModel):
    project_id: str
    locations: list[ProjectLocationRow]


def _first_street_segment(value: str | None) -> str:
    """Normalize slash-separated street aliases from dim_loc.

    - Two or more ``/`` characters: use only the first segment.
    - Exactly one ``/``: keep the full value (both names as one).
    """
    text = (value or "").strip()
    if not text:
        return ""
    if text.count("/") >= 2:
        return text.split("/")[0].strip()
    return text


def _format_dim_loc_address(
    *,
    loc_index: str,
    loc_city: str | None,
    loc_county: str | None,
    loc_street_ns: str | None,
    loc_street_ew: str | None,
) -> tuple[str, str]:
    """Return (display label, geocoder query) for a dim_loc row."""
    ns = _first_street_segment(loc_street_ns)
    ew = _first_street_segment(loc_street_ew)
    city = (loc_city or "").strip()
    county = (loc_county or "").strip()
    street = ""
    geocode_street = ""
    if ns and ew:
        street = f"{ns} & {ew}"
        geocode_street = f"{ns} and {ew}"
    elif ns or ew:
        street = ns or ew
        geocode_street = street
    label_parts = [p for p in [street, city, county] if p]
    if label_parts:
        label = ", ".join(label_parts)
        geocode_parts = [p for p in [geocode_street or street, city, county] if p]
        geocode = ", ".join(geocode_parts)
    else:
        label = f"Loc {loc_index}" if loc_index else "Unknown location"
        geocode = label
    return label, geocode


def _payload_float(raw: Any) -> float | None:
    if raw is None:
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    if value != value:  # NaN
        return None
    return value


@router.get("/project-locations", response_model=ProjectLocationsResponse)
def list_project_locations(project_id: str) -> ProjectLocationsResponse:
    project_code = str(project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")

    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    with engine.connect() as conn:
        project_row = conn.execute(
            _sql_text(
                """
                SELECT p.proj_id, p.project_code
                FROM dim_proj p
                WHERE LOWER(COALESCE(p.project_code, '')) = LOWER(:project_id)
                LIMIT 1
                """
            ),
            {"project_id": project_code},
        ).fetchone()
        if not project_row:
            raise HTTPException(status_code=404, detail=f"Project ID '{project_code}' was not found.")

        rows = conn.execute(
            _sql_text(
                """
                SELECT
                  l.loc_id::text AS loc_id,
                  COALESCE(NULLIF(BTRIM(l.loc_index), ''), NULLIF(BTRIM(l.payload->>'location_index'), '')) AS loc_index,
                  l.loc_city,
                  l.loc_county,
                  l.loc_street_ns,
                  l.loc_street_ew,
                  l.payload->>'lat' AS pin_lat,
                  l.payload->>'lng' AS pin_lng,
                  l.payload->>'source' AS pin_source,
                  l.payload->>'study_type' AS pin_study
                FROM dim_loc l
                WHERE l.proj_id = :proj_id
                  AND (
                    NULLIF(BTRIM(l.loc_index), '') IS NOT NULL
                    OR NULLIF(BTRIM(l.payload->>'location_index'), '') IS NOT NULL
                  )
                ORDER BY loc_index ASC NULLS LAST, l.created_at ASC NULLS LAST, l.loc_id ASC
                """
            ),
            {"proj_id": project_row[0]},
        ).fetchall()

    locations: list[ProjectLocationRow] = []
    for (
        loc_id,
        loc_index,
        loc_city,
        loc_county,
        loc_street_ns,
        loc_street_ew,
        pin_lat,
        pin_lng,
        pin_source,
        pin_study,
    ) in rows:
        index_text = str(loc_index or "").strip()
        loc_id_text = str(loc_id or "").strip()
        if not index_text or not loc_id_text:
            continue
        address_label, geocode_query = _format_dim_loc_address(
            loc_index=index_text,
            loc_city=str(loc_city) if loc_city is not None else None,
            loc_county=str(loc_county) if loc_county is not None else None,
            loc_street_ns=str(loc_street_ns) if loc_street_ns is not None else None,
            loc_street_ew=str(loc_street_ew) if loc_street_ew is not None else None,
        )
        lat = _payload_float(pin_lat)
        lng = _payload_float(pin_lng)
        source_text = str(pin_source or "").strip() or None
        locations.append(
            ProjectLocationRow(
                loc_id=loc_id_text,
                loc_index=index_text,
                loc_city=str(loc_city).strip() if loc_city else None,
                loc_county=str(loc_county).strip() if loc_county else None,
                loc_street_ns=str(loc_street_ns).strip() if loc_street_ns else None,
                loc_street_ew=str(loc_street_ew).strip() if loc_street_ew else None,
                address_label=address_label,
                geocode_query=geocode_query,
                lat=lat,
                lng=lng,
                pin_source=source_text,
                pin_study=str(pin_study or "").strip().upper() or None,
            )
        )

    return ProjectLocationsResponse(project_id=str(project_row[1]), locations=locations)


@router.get("/bt-all-flow")
def get_bt_all_flow(project_id: str) -> dict[str, Any]:
    """Project-wide BT file list for All Flow (every location index).

    Returns catalog stubs only. Counts load later in batches from
    /upload/data-visual. Independent of Analytics Explorer's location_id filter.
    """
    project_code = str(project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")

    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    with engine.connect() as conn:
        project_row = conn.execute(
            _sql_text(
                """
                SELECT p.proj_id, p.project_code
                FROM dim_proj p
                WHERE LOWER(COALESCE(p.project_code, '')) = LOWER(:project_id)
                LIMIT 1
                """
            ),
            {"project_id": project_code},
        ).fetchone()
        if not project_row:
            raise HTTPException(status_code=404, detail=f"Project ID '{project_code}' was not found in dim_proj.")

    return _bt_all_locations_payload(project_code=str(project_row[1]), proj_id=project_row[0])


@router.get("/bt-atr-flow")
def get_bt_atr_flow(project_id: str) -> dict[str, Any]:
    """ATR/ADT through-volumes from the project's finished ALG reports (one file per ATR loc)."""
    project_code = str(project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")
    try:
        files = fetch_project_atr_files(project_code)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {"ok": True, "project_code": project_code, "files": files}


@router.get("/alg-report-saved")
def get_alg_report_saved(
    project_id: str,
    run_trans_id: str | None = None,
) -> dict[str, Any]:
    """Finished ALG report of every location for the selected TRJ run."""
    project_code = str(project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")
    try:
        return fetch_project_saved_alg_report(project_code, run_trans_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class AllFlowStateResponse(BaseModel):
    project_id: str
    state: dict[str, Any] | None = None


class AllFlowStatePutRequest(BaseModel):
    project_id: str
    state: dict[str, Any] = Field(default_factory=dict)
    modified_by: str | None = None


class AllFlowStatePutResponse(BaseModel):
    project_id: str
    state: dict[str, Any]
    dim_loc_updated: int = 0


def _resolve_proj_row(conn: Any, project_code: str) -> Any:
    project_row = conn.execute(
        _sql_text(
            """
            SELECT p.proj_id, p.project_code
            FROM dim_proj p
            WHERE LOWER(COALESCE(p.project_code, '')) = LOWER(:project_id)
            LIMIT 1
            """
        ),
        {"project_id": project_code},
    ).fetchone()
    if not project_row:
        raise HTTPException(status_code=404, detail=f"Project ID '{project_code}' was not found.")
    return project_row


@router.get("/all-flow-state", response_model=AllFlowStateResponse)
def get_all_flow_state(project_id: str) -> AllFlowStateResponse:
    """Load saved All Flow layout from dim_loc.payload (per location)."""
    project_code = str(project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")

    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    with engine.connect() as conn:
        project_row = _resolve_proj_row(conn, project_code)
        state = load_all_flow_state(conn, proj_id=str(project_row[0]))

    return AllFlowStateResponse(project_id=str(project_row[1]), state=state)


@router.put("/all-flow-state", response_model=AllFlowStatePutResponse)
def put_all_flow_state(body: AllFlowStatePutRequest) -> AllFlowStatePutResponse:
    """Upsert All Flow layout into each matching dim_loc.payload (not tbl_proj_details)."""
    project_code = str(body.project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")
    if not isinstance(body.state, dict):
        raise HTTPException(status_code=400, detail="state must be an object.")

    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    with engine.begin() as conn:
        project_row = _resolve_proj_row(conn, project_code)
        proj_id = str(project_row[0])
        stored, dim_updated = upsert_all_flow_state(
            conn,
            proj_id=proj_id,
            state=body.state,
            modified_by=(body.modified_by or None),
        )

    return AllFlowStatePutResponse(
        project_id=str(project_row[1]),
        state=stored,
        dim_loc_updated=dim_updated,
    )


class AllFlowEditItem(BaseModel):
    study: str
    loc: str
    interval: str
    movement: str
    class_key: str = ""
    value: int


class AllFlowEditsPutRequest(BaseModel):
    project_id: str
    edits: list[AllFlowEditItem] = Field(default_factory=list)
    created_by: str | None = None


class AllFlowEditsResponse(BaseModel):
    project_id: str
    ok: bool = True
    edits: list[dict[str, Any]] = Field(default_factory=list)
    tmc: int = 0
    atr: int = 0


@router.get("/all-flow-edits", response_model=AllFlowEditsResponse)
def get_all_flow_edits(project_id: str) -> AllFlowEditsResponse:
    """TMC and ATR overlay counts written by All Flow Save."""
    project_code = str(project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")

    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    with engine.connect() as conn:
        _resolve_proj_row(conn, project_code)
        edits = load_all_flow_saved_edits(conn, project_code)

    return AllFlowEditsResponse(project_id=project_code, edits=edits)


@router.put("/all-flow-edits", response_model=AllFlowEditsResponse)
def put_all_flow_edits(request: Request, body: AllFlowEditsPutRequest) -> AllFlowEditsResponse:
    """Write edited All Flow counts to tbl_deliv_*. Cancel is a no-op on the client."""
    project_code = str(body.project_id or "").strip()
    if not project_code:
        raise HTTPException(status_code=400, detail="project_id is required.")

    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=500, detail="Database is not configured.")

    try:
        with engine.begin() as conn:
            project_row = _resolve_proj_row(conn, project_code)
            saved = save_all_flow_edits(
                conn,
                project_code=str(project_row[1]),
                edits=[item.model_dump() for item in body.edits],
                # The signed-in editor's name, never a name the browser typed.
                created_by=resolve_request_created_by(request) or normalize_created_by(body.created_by),
            )
            overlay = load_all_flow_saved_edits(conn, str(project_row[1]))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return AllFlowEditsResponse(
        project_id=str(project_row[1]),
        edits=overlay,
        tmc=int(saved.get("tmc") or 0),
        atr=int(saved.get("atr") or 0),
    )


class McRawFileResponse(BaseModel):
    trans_id: str
    file_name: str
    raw_text: str


@router.get("/metrocount/raw-file/{trans_id}", response_model=McRawFileResponse)
def get_metrocount_raw_file(trans_id: str) -> McRawFileResponse:
    """Return original MetroCount source text from dim_job_trans.payload (raw_text or result.raw_text)."""
    engine = get_engine()
    if engine is None:
        raise HTTPException(status_code=503, detail="Database is not configured.")
    with engine.connect() as conn:
        row = conn.execute(
            _sql_text(
                """
                SELECT
                  d.trans_id::text,
                  d.file_name,
                  COALESCE(
                    NULLIF(d.payload->>'raw_text', ''),
                    NULLIF(d.payload->'result'->>'raw_text', ''),
                    NULLIF(d.payload->'result'->'meta'->>'raw_text', '')
                  ) AS raw_text
                FROM dim_job_trans d
                WHERE d.trans_id = CAST(:trans_id AS uuid)
                  AND d.source IN ('mc', 'mc_txt', 'mc_txt_api')
                LIMIT 1
                """
            ),
            {"trans_id": trans_id},
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="MetroCount source file not found.")
    raw_text = row[2]
    if not raw_text:
        raise HTTPException(
            status_code=404,
            detail="Raw source text is not available for this file.",
        )
    return McRawFileResponse(
        trans_id=str(row[0]),
        file_name=str(row[1] or "metrocount.txt"),
        raw_text=str(raw_text),
    )
