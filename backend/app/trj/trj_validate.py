"""Database-only validation for latest TRJ ingest rows in tbl_job_trans."""

from __future__ import annotations

import ast
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import text as _sa_text
from sqlalchemy.exc import SQLAlchemyError

from app.db import get_engine
from app.bt.bt_parse import floor_to_15_min
from app.bt.bt_trans_object import sql_coalesce_speed
from app.services.location_index import sql_location_index_equals, sql_path_contains_project_location
from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED

_INTERVAL_STEP = timedelta(minutes=15)
# Frame clock is 25 fps. Analytics buckets from this minute so a custom
# interval can go down to 1 minute. Stored interval_start may still be a
# coarser slot from an older ingest; capture time plus the frame rebuilds it.
_TRJ_FPS = 25.0
_TRJ_EVENT_MINUTE_SQL = f"""
CASE
  WHEN d.capture_date IS NOT NULL
   AND COALESCE(t.end_frame, t.start_frame) IS NOT NULL
  THEN date_trunc(
    'minute',
    d.capture_date + (
      COALESCE(t.end_frame, t.start_frame)::double precision / {_TRJ_FPS}
    ) * INTERVAL '1 second'
  )
  ELSE date_trunc('minute', t.interval_start)
END
"""
_TRJ_FILE_STEP = timedelta(minutes=30)
_MAX_ISSUES_PER_SECTION = 80
_MAX_RUN_HISTORY = 50
# Loading per-file analytics rows for validation scales poorly on large runs.
_MAX_FILES_WITH_ANALYTICS_ROWS = 75
_MAX_TRAJECTORY_ROWS_FOR_ANALYTICS = 25_000

_SQL_TRJ_LOC_INDEX_EQ = sql_location_index_equals("l.loc_index", param="location_id")
_SQL_TRJ_EXTRA_LOC_EQ = sql_location_index_equals(
    "d.payload->'extra_params'->>'location_id'",
    param="location_id",
)
_SQL_TRJ_PREFIX_MATCH = sql_path_contains_project_location(
    "d.payload->>'source_prefix'",
    project_param="project_code",
    loc_param="location_id",
)
_SQL_TRJ_FILE_PATH_MATCH = sql_path_contains_project_location(
    "f.file_name",
    project_param="project_code",
    loc_param="location_id",
)


def _trj_sql(template: str) -> str:
    return (
        template.replace("__TRJ_LOC_INDEX_EQ__", _SQL_TRJ_LOC_INDEX_EQ)
        .replace("__TRJ_EXTRA_LOC_EQ__", _SQL_TRJ_EXTRA_LOC_EQ)
        .replace("__TRJ_PREFIX_MATCH__", _SQL_TRJ_PREFIX_MATCH)
        .replace("__TRJ_FILE_PATH_MATCH__", _SQL_TRJ_FILE_PATH_MATCH)
    )


def text(statement: str, *args: Any, **kwargs: Any):
    if isinstance(statement, str) and "__TRJ_" in statement:
        statement = _trj_sql(statement)
    return _sa_text(statement, *args, **kwargs)


def _normalize_type_token(value: Any) -> str:
    return str(value or "").strip().upper()


def _type_tokens_from_value(value: Any) -> list[str]:
    if isinstance(value, list):
        values = value
    elif isinstance(value, str):
        text_value = value.strip()
        if not text_value:
            return []
        try:
            parsed = json.loads(text_value)
        except json.JSONDecodeError:
            try:
                parsed = ast.literal_eval(text_value)
            except (SyntaxError, ValueError):
                parsed = [text_value]
        values = parsed if isinstance(parsed, list) else [parsed]
    elif value is None:
        return []
    else:
        values = [value]
    return [token for item in values if (token := _normalize_type_token(item))]


def _vehicle_type_tokens_from_seed() -> set[str]:
    tokens: set[str] = set()
    for row in VEHICLE_TYPE_SEED:
        code = _normalize_type_token(row.get("type_code"))
        if code:
            tokens.add(code)
        for legacy in row.get("legacy_codes") or []:
            token = _normalize_type_token(legacy)
            if token:
                tokens.add(token)
    return tokens


def _vehicle_type_tokens(conn: Any) -> set[str]:
    try:
        rows = conn.execute(
            text(
                """
                SELECT type_code, legacy_codes
                FROM dim_vehicle_type
                WHERE is_active = true
                """
            )
        ).fetchall()
    except SQLAlchemyError:
        return _vehicle_type_tokens_from_seed()

    tokens: set[str] = set()
    for type_code, legacy_codes in rows:
        code = _normalize_type_token(type_code)
        if code:
            tokens.add(code)
        if isinstance(legacy_codes, list):
            for legacy in legacy_codes:
                token = _normalize_type_token(legacy)
                if token:
                    tokens.add(token)

    return tokens or _vehicle_type_tokens_from_seed()


def _should_include_analytics_rows(
    files: list[dict[str, Any]],
    *,
    include_analytics_rows: bool | None = None,
) -> bool:
    if include_analytics_rows is not None:
        return include_analytics_rows
    if len(files) > _MAX_FILES_WITH_ANALYTICS_ROWS:
        return False
    total_rows = sum(int(file_row.get("row_count") or 0) for file_row in files)
    return total_rows <= _MAX_TRAJECTORY_ROWS_FOR_ANALYTICS


def _invalid_type_code_summary(rows: list[dict[str, Any]], valid_tokens: set[str]) -> dict[str, Any]:
    valid = {_normalize_type_token(token) for token in valid_tokens if _normalize_type_token(token)}
    invalid_tokens: set[str] = set()
    invalid_count = 0
    missing_count = 0

    for row in rows:
        row_count = int(row.get("count_value") or 0)
        tokens = _type_tokens_from_value(row.get("types"))
        if not tokens:
            invalid_count += row_count
            missing_count += row_count
            continue

        unknown = [token for token in tokens if token not in valid]
        if unknown:
            invalid_count += row_count
            invalid_tokens.update(unknown)

    details: list[str] = []
    if invalid_tokens:
        details.append(f"Unknown type code(s): {', '.join(sorted(invalid_tokens))}.")
    if missing_count:
        details.append(f"{missing_count} row(s) are missing a vehicle type code.")

    return {
        "invalid_type_code_count": invalid_count,
        "invalid_type_codes": sorted(invalid_tokens),
        "missing_type_code_count": missing_count,
        "invalid_type_code_detail": " ".join(details),
    }


def _norm_interval(dt: datetime) -> datetime:
    ts = floor_to_15_min(dt)
    if ts.tzinfo is not None:
        ts = ts.replace(tzinfo=None)
    return ts


def _fmt_interval(dt: datetime) -> str:
    return _norm_interval(dt).strftime("%m/%d/%Y %H:%M")


def _find_missing_intervals(times: list[datetime]) -> list[str]:
    return [_fmt_interval(t) for t in _find_missing_interval_datetimes(times)]


def _find_missing_interval_datetimes(times: list[datetime]) -> list[datetime]:
    if len(times) < 2:
        return []
    ordered = sorted({_norm_interval(t) for t in times})
    missing: list[datetime] = []
    for idx in range(len(ordered) - 1):
        cur = ordered[idx]
        nxt = ordered[idx + 1]
        expected = cur + _INTERVAL_STEP
        while expected < nxt:
            missing.append(expected)
            expected += _INTERVAL_STEP
    return missing


def _fmt_time(dt: datetime) -> str:
    return _norm_interval(dt).strftime("%H:%M")


def _raw_datetime(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is not None:
        return value.replace(tzinfo=None)
    return value


def _find_source_file_for_interval(files: list[dict[str, Any]], interval_start: datetime) -> str | None:
    interval = _norm_interval(interval_start)
    interval_end = interval + _INTERVAL_STEP
    candidates: list[tuple[datetime, str]] = []
    for file_row in files:
        capture_date = _raw_datetime(file_row.get("capture_date"))
        if capture_date is None:
            continue
        file_end = capture_date + timedelta(minutes=30)
        if capture_date <= interval_end and file_end > interval:
            candidates.append((capture_date, str(file_row.get("file_name") or "unknown.trj")))
    if not candidates:
        return None
    candidates.sort(key=lambda row: row[0], reverse=True)
    return candidates[0][1]


def _trj_file_window_intervals(file_start: datetime) -> list[datetime]:
    start = _norm_interval(file_start)
    return [start, start + _INTERVAL_STEP]


def _find_missing_trj_file_windows(times: list[datetime]) -> list[dict[str, Any]]:
    """One issue per missing 30-minute TRJ file, not per 15-minute analytics slot.

    Charts still need both 15-minute slots inside the file window so a skipped
    file does not look like a real zero. Those slots are listed on
    ``covered_intervals``; the issue itself counts as a single missing file.
    """
    if len(times) < 2:
        return []
    ordered = sorted({_norm_interval(t) for t in times})
    missing: list[dict[str, Any]] = []
    for idx in range(len(ordered) - 1):
        cur = ordered[idx]
        nxt = ordered[idx + 1]
        expected_file = cur + _TRJ_FILE_STEP
        while expected_file < nxt:
            covered = _trj_file_window_intervals(expected_file)
            window_end = expected_file + _TRJ_FILE_STEP
            missing.append(
                {
                    "interval": _fmt_interval(expected_file),
                    "detail": (
                        f"Missing file coverage from {_fmt_time(expected_file)} "
                        f"to {_fmt_time(window_end)}."
                    ),
                    "covered_intervals": [_fmt_interval(slot) for slot in covered],
                }
            )
            expected_file += _TRJ_FILE_STEP
    return missing


def _missing_file_interval_labels(missing_file_issues: list[dict[str, Any]]) -> set[str]:
    labels: set[str] = set()
    for item in missing_file_issues:
        covered = item.get("covered_intervals")
        if isinstance(covered, list) and covered:
            labels.update(str(label) for label in covered if label)
            continue
        interval = item.get("interval")
        if interval:
            labels.add(str(interval))
    return labels


def _coerce_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return _norm_interval(value)
    return None


def _latest_trj_run(conn: Any, *, project_code: str, location_id: str) -> dict[str, Any] | None:
    project_code = str(project_code or "").strip()
    location_id = str(location_id or "").strip()
    path_fragment = f"{project_code}/{location_id}/".lower()
    row = conn.execute(
        text(
            """
            SELECT d.trans_id::text, d.created_at, d.payload
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE p.project_code = :project_code
              AND d.trans_type = 'trj_ingest_run'
              AND d.source = 'trj_upload_app'
              AND COALESCE(d.payload->'extra_params'->>'project_id', p.project_code) = :project_code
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
                EXISTS (
                  SELECT 1
                  FROM dim_job_trans f
                  JOIN tbl_job_trans t ON t.trans_id = f.trans_id
                  JOIN dim_loc l ON l.loc_id = t.loc_id
                  WHERE f.parent_trans_id = d.trans_id
                    AND f.trans_type = 'source_file'
                    AND f.source = 'trj'
                    AND l.proj_id = p.proj_id
                    AND __TRJ_LOC_INDEX_EQ__
                  LIMIT 1
                )
                OR
                __TRJ_EXTRA_LOC_EQ__
                OR __TRJ_PREFIX_MATCH__
                OR EXISTS (
                  SELECT 1
                  FROM dim_job_trans f
                  WHERE f.parent_trans_id = d.trans_id
                    AND f.trans_type = 'source_file'
                    AND f.source = 'trj'
                    AND __TRJ_FILE_PATH_MATCH__
                  LIMIT 1
                )
              )
            ORDER BY d.created_at DESC
            LIMIT 1
            """
        ),
        {"project_code": project_code, "location_id": location_id, "path_fragment": path_fragment},
    ).fetchone()
    if not row:
        row = conn.execute(
            text(
                """
                SELECT
                  d.trans_id::text,
                  d.created_at,
                  d.payload
                FROM dim_job_trans f
                JOIN dim_job_trans d ON d.trans_id = f.parent_trans_id
                JOIN dim_proj p ON p.proj_id = f.proj_id
                WHERE p.project_code = :project_code
                  AND f.trans_type = 'source_file'
                  AND f.source = 'trj'
                  AND (
                    __TRJ_FILE_PATH_MATCH__
                    OR EXISTS (
                      SELECT 1
                      FROM tbl_job_trans t
                      JOIN dim_loc l ON l.loc_id = t.loc_id
                      WHERE t.trans_id = f.trans_id
                        AND l.proj_id = p.proj_id
                        AND __TRJ_LOC_INDEX_EQ__
                      LIMIT 1
                    )
                  )
                GROUP BY d.trans_id, d.created_at, d.payload
                ORDER BY MAX(f.created_at) DESC, d.created_at DESC
                LIMIT 1
                """
            ),
            {"project_code": project_code, "location_id": location_id, "path_fragment": path_fragment},
        ).fetchone()
    if not row:
        return None
    return {"trans_id": row[0], "created_at": row[1], "payload": row[2] or {}}


def _normalize_trj_prefix(value: str | None) -> str:
    return str(value or "").replace("\\", "/").strip().strip("/").lower()


def _trj_run_match_row(
    *,
    trans_id: str,
    created_at: Any,
    payload: dict[str, Any] | None,
    matched_by: str,
) -> dict[str, Any]:
    payload = payload if isinstance(payload, dict) else {}
    extra = payload.get("extra_params") if isinstance(payload.get("extra_params"), dict) else {}
    created = created_at.isoformat() if hasattr(created_at, "isoformat") else str(created_at or "")
    return {
        "run_trans_id": trans_id,
        "created_at": created,
        "project_id": str(extra.get("project_id") or payload.get("project_code") or "").strip() or None,
        "location_id": str(extra.get("location_id") or "").strip() or None,
        "source_prefix": str(payload.get("source_prefix") or "").strip() or None,
        "matched_by": matched_by,
    }


def check_existing_trj_uploads(
    *,
    project_id: str | None = None,
    location_id: str | None = None,
    source_prefixes: list[str] | None = None,
) -> dict[str, Any]:
    """Return prior completed TRJ ingest runs for reprocess notification.

    Matches by project+location when both are provided, and/or by GCS source
    prefix so cloud folder selection can warn before Process is clicked.
    """
    project_id = str(project_id or "").strip()
    location_id = str(location_id or "").strip()
    prefixes = [
        _normalize_trj_prefix(p)
        for p in (source_prefixes or [])
        if _normalize_trj_prefix(p)
    ]
    matches: list[dict[str, Any]] = []
    seen: set[str] = set()

    def _add(row: dict[str, Any] | None) -> None:
        if not row:
            return
        key = str(row.get("run_trans_id") or "")
        if not key or key in seen:
            return
        seen.add(key)
        matches.append(row)

    engine = get_engine()
    if engine is None:
        return {"exists": False, "matches": []}

    with engine.connect() as conn:
        if project_id and location_id:
            run = _latest_trj_run(conn, project_code=project_id, location_id=location_id)
            if run:
                _add(
                    _trj_run_match_row(
                        trans_id=str(run["trans_id"]),
                        created_at=run.get("created_at"),
                        payload=run.get("payload") if isinstance(run.get("payload"), dict) else {},
                        matched_by="project_location",
                    )
                )

        for prefix in prefixes[:20]:
            rows = conn.execute(
                text(
                    """
                    SELECT d.trans_id::text, d.created_at, d.payload
                    FROM dim_job_trans d
                    WHERE d.trans_type = 'trj_ingest_run'
                      AND d.source = 'trj_upload_app'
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
                        POSITION(
                          :prefix IN LOWER(REPLACE(COALESCE(d.payload->>'source_prefix', ''), '\\', '/'))
                        ) > 0
                        OR EXISTS (
                          SELECT 1
                          FROM dim_job_trans f
                          WHERE f.parent_trans_id = d.trans_id
                            AND f.trans_type = 'source_file'
                            AND f.source = 'trj'
                            AND POSITION(
                              :prefix IN LOWER(REPLACE(COALESCE(f.file_name, ''), '\\', '/'))
                            ) > 0
                          LIMIT 1
                        )
                      )
                    ORDER BY d.created_at DESC
                    LIMIT 5
                    """
                ),
                {"prefix": prefix},
            ).fetchall()
            for trans_id, created_at, payload in rows:
                _add(
                    _trj_run_match_row(
                        trans_id=str(trans_id),
                        created_at=created_at,
                        payload=payload if isinstance(payload, dict) else {},
                        matched_by="source_prefix",
                    )
                )

        if project_id and not location_id and not matches:
            row = conn.execute(
                text(
                    """
                    SELECT d.trans_id::text, d.created_at, d.payload
                    FROM dim_job_trans d
                    JOIN dim_proj p ON p.proj_id = d.proj_id
                    WHERE p.project_code = :project_code
                      AND d.trans_type = 'trj_ingest_run'
                      AND d.source = 'trj_upload_app'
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
                    ORDER BY d.created_at DESC
                    LIMIT 1
                    """
                ),
                {"project_code": project_id},
            ).fetchone()
            if row:
                _add(
                    _trj_run_match_row(
                        trans_id=str(row[0]),
                        created_at=row[1],
                        payload=row[2] if isinstance(row[2], dict) else {},
                        matched_by="project",
                    )
                )

    return {"exists": len(matches) > 0, "matches": matches}


def _trj_run_history(conn: Any, *, project_code: str, location_id: str) -> list[dict[str, Any]]:
    """All completed TRJ ingest runs for this project/location, newest first."""
    project_code = str(project_code or "").strip()
    location_id = str(location_id or "").strip()
    path_fragment = f"{project_code}/{location_id}/".lower()
    params = {
        "project_code": project_code,
        "location_id": location_id,
        "path_fragment": path_fragment,
        "history_limit": _MAX_RUN_HISTORY,
    }
    rows = conn.execute(
        text(
            """
            SELECT d.trans_id::text, d.created_at
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE p.project_code = :project_code
              AND d.trans_type = 'trj_ingest_run'
              AND d.source = 'trj_upload_app'
              AND COALESCE(d.payload->'extra_params'->>'project_id', p.project_code) = :project_code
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
                EXISTS (
                  SELECT 1
                  FROM dim_job_trans f
                  JOIN tbl_job_trans t ON t.trans_id = f.trans_id
                  JOIN dim_loc l ON l.loc_id = t.loc_id
                  WHERE f.parent_trans_id = d.trans_id
                    AND f.trans_type = 'source_file'
                    AND f.source = 'trj'
                    AND l.proj_id = p.proj_id
                    AND __TRJ_LOC_INDEX_EQ__
                  LIMIT 1
                )
                OR
                __TRJ_EXTRA_LOC_EQ__
                OR __TRJ_PREFIX_MATCH__
                OR EXISTS (
                  SELECT 1
                  FROM dim_job_trans f
                  WHERE f.parent_trans_id = d.trans_id
                    AND f.trans_type = 'source_file'
                    AND f.source = 'trj'
                    AND __TRJ_FILE_PATH_MATCH__
                  LIMIT 1
                )
              )
            ORDER BY d.created_at DESC
            LIMIT :history_limit
            """
        ),
        params,
    ).fetchall()
    if not rows:
        rows = conn.execute(
            text(
                """
                SELECT d.trans_id::text, d.created_at
                FROM dim_job_trans f
                JOIN dim_job_trans d ON d.trans_id = f.parent_trans_id
                JOIN dim_proj p ON p.proj_id = f.proj_id
                WHERE p.project_code = :project_code
                  AND f.trans_type = 'source_file'
                  AND f.source = 'trj'
                  AND (
                    __TRJ_FILE_PATH_MATCH__
                    OR EXISTS (
                      SELECT 1
                      FROM tbl_job_trans t
                      JOIN dim_loc l ON l.loc_id = t.loc_id
                      WHERE t.trans_id = f.trans_id
                        AND l.proj_id = p.proj_id
                        AND __TRJ_LOC_INDEX_EQ__
                      LIMIT 1
                    )
                  )
                GROUP BY d.trans_id, d.created_at
                ORDER BY MAX(f.created_at) DESC, d.created_at DESC
                LIMIT :history_limit
                """
            ),
            params,
        ).fetchall()
    return [
        {
            "run_trans_id": str(trans_id),
            "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
        }
        for trans_id, created_at in rows
    ]


def _trj_location_index_for_run(conn: Any, run_trans_id: str) -> str | None:
    row = conn.execute(
        text(
            """
            SELECT l.loc_index
            FROM dim_job_trans f
            JOIN tbl_job_trans t ON t.trans_id = f.trans_id
            JOIN dim_loc l ON l.loc_id = t.loc_id
            WHERE f.parent_trans_id = CAST(:run_trans_id AS uuid)
              AND f.trans_type = 'source_file'
              AND f.source = 'trj'
              AND NULLIF(BTRIM(COALESCE(l.loc_index, '')), '') IS NOT NULL
            GROUP BY l.loc_index
            ORDER BY COUNT(*) DESC, l.loc_index
            LIMIT 1
            """
        ),
        {"run_trans_id": run_trans_id},
    ).fetchone()
    return str(row[0]) if row and row[0] is not None else None


def _trj_run_by_trans_id(conn: Any, *, run_trans_id: str) -> dict[str, Any] | None:
    run_trans_id = str(run_trans_id or "").strip()
    if not run_trans_id:
        return None
    row = conn.execute(
        text(
            """
            SELECT d.trans_id::text, d.created_at, d.payload
            FROM dim_job_trans d
            WHERE d.trans_id::text = :run_trans_id
              AND d.trans_type = 'trj_ingest_run'
              AND d.source = 'trj_upload_app'
            LIMIT 1
            """
        ),
        {"run_trans_id": run_trans_id},
    ).fetchone()
    if not row:
        return None
    return {
        "trans_id": row[0],
        "created_at": row[1],
        "payload": row[2] or {},
        "location_id": _trj_location_index_for_run(conn, row[0]),
    }


def _trj_files_for_run(
    conn: Any,
    run_trans_id: str,
    location_id: str | None = None,
) -> list[dict[str, Any]]:
    rows = conn.execute(
        text(
            """
            SELECT
              d.trans_id::text,
              d.file_name,
              d.created_at,
              d.capture_date,
              d.payload,
              COUNT(DISTINCT t.job_txn_id) AS row_count,
              COUNT(DISTINCT t.job_txn_id) FILTER (WHERE t.interval_start IS NULL) AS null_interval_count,
              COUNT(*) FILTER (
                WHERE t.job_txn_id IS NOT NULL
                  AND (o.job_txn_id IS NULL OR o.movement IS NULL OR BTRIM(o.movement) = '')
              ) AS null_movement_count,
              COUNT(*) FILTER (
                WHERE t.job_txn_id IS NOT NULL
                  AND (o.job_txn_id IS NULL OR o.entry_name IS NULL OR BTRIM(o.entry_name) = '')
              ) AS null_entry_count,
              COUNT(*) FILTER (
                WHERE t.job_txn_id IS NOT NULL
                  AND (o.job_txn_id IS NULL OR o.exit_name IS NULL OR BTRIM(o.exit_name) = '')
              ) AS null_exit_count,
              COUNT(*) FILTER (
                WHERE t.job_txn_id IS NOT NULL
                  AND (o.job_txn_id IS NULL OR o.count_value IS NULL)
              ) AS null_count_count,
              COUNT(*) FILTER (
                WHERE t.job_txn_id IS NOT NULL
                  AND o.job_txn_id IS NOT NULL
                  AND o.count_value <> 1
              ) AS unexpected_count_count,
              COUNT(DISTINCT t.interval_start) FILTER (WHERE t.interval_start IS NOT NULL) AS interval_count
            FROM dim_job_trans d
            LEFT JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            LEFT JOIN tbl_trans_object o ON o.job_txn_id = t.job_txn_id
            WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
              AND (
                :location_id IS NULL
                OR EXISTS (
                  SELECT 1
                  FROM dim_loc l
                  WHERE l.loc_id = t.loc_id
                    AND __TRJ_LOC_INDEX_EQ__
                )
              )
            GROUP BY d.trans_id, d.file_name, d.created_at, d.capture_date, d.payload
            ORDER BY d.capture_date NULLS LAST, d.file_name
            """
        ),
        {"run_trans_id": run_trans_id, "location_id": location_id},
    ).fetchall()
    return [
        {
            "trans_id": row[0],
            "file_name": Path(str(row[1] or "")).name if row[1] else "unknown.trj",
            "object_name": str(row[1] or ""),
            "created_at": row[2],
            "capture_date": row[3],
            "payload": row[4] or {},
            "row_count": int(row[5] or 0),
            "null_interval_count": int(row[6] or 0),
            "null_movement_count": int(row[7] or 0),
            "null_entry_count": int(row[8] or 0),
            "null_exit_count": int(row[9] or 0),
            "null_count_count": int(row[10] or 0),
            "unexpected_count_count": int(row[11] or 0),
            "interval_count": int(row[12] or 0),
        }
        for row in rows
    ]


def _interval_times_for_run(
    conn: Any,
    run_trans_id: str,
    location_id: str | None = None,
) -> list[datetime]:
    rows = conn.execute(
        text(
            """
            SELECT DISTINCT t.interval_start
            FROM tbl_job_trans t
            JOIN dim_job_trans d ON d.trans_id = t.trans_id
            WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
              AND t.interval_start IS NOT NULL
              AND (
                :location_id IS NULL
                OR EXISTS (
                  SELECT 1
                  FROM dim_loc l
                  WHERE l.loc_id = t.loc_id
                    AND __TRJ_LOC_INDEX_EQ__
                )
              )
            ORDER BY t.interval_start
            """
        ),
        {"run_trans_id": run_trans_id, "location_id": location_id},
    ).fetchall()
    return [ts for (ts,) in rows if isinstance(ts, datetime)]


def _trj_analytics_rows_for_run(
    conn: Any,
    run_trans_id: str,
    location_id: str | None = None,
) -> dict[str, list[dict[str, Any]]]:
    speed_expr = sql_coalesce_speed()  # fixed table alias fragment; no user input
    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT
              d.trans_id::text,
              {_TRJ_EVENT_MINUTE_SQL} AS interval_start,
              o.movement,
              o.entry_name,
              o.exit_name,
              o.types,
              SUM(COALESCE(o.count_value, 0)) AS count_value,
              AVG({speed_expr}) FILTER (WHERE {speed_expr} IS NOT NULL) AS speed_value,
              t.zone_index
            FROM dim_job_trans d
            JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            JOIN tbl_trans_object o ON o.job_txn_id = t.job_txn_id
            WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
              AND t.interval_start IS NOT NULL
              AND (
                :location_id IS NULL
                OR EXISTS (
                  SELECT 1
                  FROM dim_loc l
                  WHERE l.loc_id = t.loc_id
                    AND __TRJ_LOC_INDEX_EQ__
                )
              )
            GROUP BY d.trans_id, {_TRJ_EVENT_MINUTE_SQL}, o.movement, o.entry_name, o.exit_name, o.types, t.zone_index
            ORDER BY d.trans_id, interval_start, o.movement
            """
        ),
        {"run_trans_id": run_trans_id, "location_id": location_id},
    ).fetchall()

    by_file: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        trans_id = str(row[0])
        interval_start = row[1]
        by_file.setdefault(trans_id, []).append(
            {
                "interval_start": interval_start.isoformat() if isinstance(interval_start, datetime) else interval_start,
                "movement": row[2],
                "entry_name": row[3],
                "exit_name": row[4],
                "types": _type_tokens_from_value(row[5]),
                "count_value": int(row[6] or 0),
                "speed_value": float(row[7]) if row[7] is not None else None,
                "zone_index": int(row[8]) if len(row) > 8 and row[8] is not None else None,
            }
        )
    return by_file


def _trj_analytics_rows_aggregated_for_run(
    conn: Any,
    run_trans_id: str,
    location_id: str | None = None,
) -> list[dict[str, Any]]:
    """Aggregate analytics rows across all source files in a run (large-upload mode)."""
    speed_expr = sql_coalesce_speed()  # fixed table alias fragment; no user input
    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT
              {_TRJ_EVENT_MINUTE_SQL} AS interval_start,
              o.movement,
              o.entry_name,
              o.exit_name,
              o.types,
              SUM(COALESCE(o.count_value, 0)) AS count_value,
              AVG({speed_expr}) FILTER (WHERE {speed_expr} IS NOT NULL) AS speed_value,
              t.zone_index
            FROM dim_job_trans d
            JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            JOIN tbl_trans_object o ON o.job_txn_id = t.job_txn_id
            WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
              AND t.interval_start IS NOT NULL
              AND (
                :location_id IS NULL
                OR EXISTS (
                  SELECT 1
                  FROM dim_loc l
                  WHERE l.loc_id = t.loc_id
                    AND __TRJ_LOC_INDEX_EQ__
                )
              )
            GROUP BY {_TRJ_EVENT_MINUTE_SQL}, o.movement, o.entry_name, o.exit_name, o.types, t.zone_index
            ORDER BY interval_start, o.movement
            """
        ),
        {"run_trans_id": run_trans_id, "location_id": location_id},
    ).fetchall()

    aggregated: list[dict[str, Any]] = []
    for row in rows:
        interval_start = row[0]
        aggregated.append(
            {
                "interval_start": interval_start.isoformat() if isinstance(interval_start, datetime) else interval_start,
                "movement": row[1],
                "entry_name": row[2],
                "exit_name": row[3],
                "types": _type_tokens_from_value(row[4]),
                "count_value": int(row[5] or 0),
                "speed_value": float(row[6]) if row[6] is not None else None,
                "zone_index": int(row[7]) if len(row) > 7 and row[7] is not None else None,
            }
        )
    return aggregated


def _invalid_type_code_summaries_for_run(
    conn: Any,
    run_trans_id: str,
    location_id: str | None = None,
) -> dict[str, dict[str, Any]]:
    rows = conn.execute(
        text(
            """
            SELECT
              d.trans_id::text,
              COUNT(*) FILTER (
                WHERE o.job_txn_id IS NOT NULL
                  AND (
                    o.types IS NULL
                    OR BTRIM(o.types) = ''
                    OR o.types IN ('[]', 'null', 'None')
                  )
              ) AS missing_type_count,
              COUNT(*) FILTER (
                WHERE o.job_txn_id IS NOT NULL
                  AND o.types IS NOT NULL
                  AND BTRIM(o.types) NOT IN ('', '[]', 'null', 'None')
                  AND o.vehicle_type_id IS NULL
              ) AS unknown_type_count
            FROM dim_job_trans d
            JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            LEFT JOIN tbl_trans_object o ON o.job_txn_id = t.job_txn_id
            WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
              AND d.trans_type = 'source_file'
              AND d.source = 'trj'
              AND (
                :location_id IS NULL
                OR EXISTS (
                  SELECT 1
                  FROM dim_loc l
                  WHERE l.loc_id = t.loc_id
                    AND __TRJ_LOC_INDEX_EQ__
                )
              )
            GROUP BY d.trans_id
            """
        ),
        {"run_trans_id": run_trans_id, "location_id": location_id},
    ).fetchall()

    summaries: dict[str, dict[str, Any]] = {}
    for trans_id, missing_type_count, unknown_type_count in rows:
        missing_count = int(missing_type_count or 0)
        unknown_count = int(unknown_type_count or 0)
        invalid_count = missing_count + unknown_count
        details: list[str] = []
        if unknown_count:
            details.append(f"{unknown_count} row(s) have an unknown vehicle type code.")
        if missing_count:
            details.append(f"{missing_count} row(s) are missing a vehicle type code.")
        summaries[str(trans_id)] = {
            "invalid_type_code_count": invalid_count,
            "invalid_type_codes": [],
            "missing_type_code_count": missing_count,
            "invalid_type_code_detail": " ".join(details),
        }
    return summaries


def fetch_trj_analytics_rows(
    *,
    project_code: str,
    location_id: str,
    location_ids: list[str] | None = None,
    run_trans_id: str | None = None,
    include_all_zones: bool = False,
) -> dict[str, Any]:
    """Return analytics rows for the latest completed TRJ ingest run."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")

    with engine.connect() as conn:
        run = _trj_run_by_trans_id(conn, run_trans_id=run_trans_id) if run_trans_id else None
        if not run:
            run = _latest_trj_run(conn, project_code=project_code, location_id=location_id)
        if not run:
            return {
                "ok": False,
                "project_code": project_code,
                "location_id": location_id,
                "run_trans_id": None,
                "results": [],
            }

        analytics_location_id = None if include_all_zones else location_id
        files = _trj_files_for_run(conn, run["trans_id"], analytics_location_id)
        include_per_file = _should_include_analytics_rows(files)

        if include_per_file:
            analytics_rows_by_file = _trj_analytics_rows_for_run(
                conn,
                run["trans_id"],
                analytics_location_id,
            )
            results = [
                {
                    "object_name": file_row["object_name"],
                    "file_name": file_row["file_name"],
                    "trans_id": file_row["trans_id"],
                    "rows": analytics_rows_by_file.get(file_row["trans_id"], []),
                }
                for file_row in files
            ]
            analytics_mode = "per_file"
        else:
            aggregated_rows = _trj_analytics_rows_aggregated_for_run(
                conn,
                run["trans_id"],
                analytics_location_id,
            )
            results = [
                {
                    "object_name": "",
                    "file_name": "All TRJ files",
                    "trans_id": run["trans_id"],
                    "rows": aggregated_rows,
                }
            ]
            analytics_mode = "aggregated"

    response = {
        "ok": True,
        "project_code": project_code,
        "location_id": location_id,
        "run_trans_id": run["trans_id"],
        "files_checked": len(files),
        "analytics_mode": analytics_mode,
        "results": results,
    }

    configured_locations = [str(value).strip() for value in (location_ids or []) if str(value).strip()]
    if include_all_zones and len(configured_locations) > 1:
        response["zone_results"] = {
            str(zone_index): fetch_trj_analytics_rows(
                project_code=project_code,
                location_id=zone_location_id,
                run_trans_id=run["trans_id"],
            )["results"]
            for zone_index, zone_location_id in enumerate(configured_locations)
        }

    return response


def _file_issues(file_row: dict[str, Any]) -> dict[str, list[dict[str, str]]]:
    interval = _coerce_datetime(file_row.get("capture_date"))
    interval_label = _fmt_interval(interval) if interval else ""
    file_name = str(file_row.get("file_name") or "unknown.trj")
    payload = file_row.get("payload") if isinstance(file_row.get("payload"), dict) else {}
    expected_rows = int(payload.get("trajectory_count") or 0)
    row_count = int(file_row.get("row_count") or 0)

    issues: dict[str, list[dict[str, str]]] = {
        "empty_intervals": [],
        "null_intervals": [],
        "null_movements": [],
        "null_count_values": [],
        "unexpected_count_values": [],
        "invalid_type_codes": [],
        "missing_entry_exit": [],
        "row_count_mismatches": [],
    }

    if row_count == 0:
        issues["empty_intervals"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "detail": (
                    f"Missing data from {_fmt_time(interval)} to {_fmt_time(interval + _INTERVAL_STEP)}."
                    if interval
                    else "This TRJ file has no trajectory data."
                ),
            }
        )
    if int(file_row.get("null_interval_count") or 0):
        issues["null_intervals"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "count": str(file_row["null_interval_count"]),
            }
        )
    if int(file_row.get("null_movement_count") or 0):
        issues["null_movements"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "count": str(file_row["null_movement_count"]),
            }
        )
    if int(file_row.get("null_count_count") or 0):
        issues["null_count_values"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "count": str(file_row["null_count_count"]),
            }
        )
    if int(file_row.get("unexpected_count_count") or 0):
        issues["unexpected_count_values"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "count": str(file_row["unexpected_count_count"]),
            }
        )
    if int(file_row.get("invalid_type_code_count") or 0):
        issues["invalid_type_codes"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "count": str(file_row["invalid_type_code_count"]),
                "detail": file_row.get("invalid_type_code_detail") or "Vehicle type code needs review.",
            }
        )
    missing_entry_exit = int(file_row.get("null_entry_count") or 0) + int(file_row.get("null_exit_count") or 0)
    if missing_entry_exit:
        issues["missing_entry_exit"].append(
            {"interval": interval_label, "file_name": file_name, "count": str(missing_entry_exit)}
        )
    if expected_rows != row_count:
        issues["row_count_mismatches"].append(
            {
                "interval": interval_label,
                "file_name": file_name,
                "expected": str(expected_rows),
                "actual": str(row_count),
            }
        )

    return issues


def validate_latest_trj_job_trans(
    *,
    project_code: str,
    location_id: str,
    location_ids: list[str] | None = None,
    run_trans_id: str | None = None,
    include_all_zones: bool = False,
    include_analytics_rows: bool | None = None,
) -> dict[str, Any]:
    """Validate the latest completed TRJ ingest run for project/location using DB rows only."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")

    with engine.connect() as conn:
        available_runs = _trj_run_history(conn, project_code=project_code, location_id=location_id)
        run = _trj_run_by_trans_id(conn, run_trans_id=run_trans_id) if run_trans_id else None
        if not run:
            run = _latest_trj_run(conn, project_code=project_code, location_id=location_id)
        if not run:
            return {
                "ok": False,
                "project_code": project_code,
                "location_id": location_id,
                "run_trans_id": None,
                "run_created_at": None,
                "available_runs": available_runs,
                "files_checked": 0,
                "files_with_issues": 0,
                "total_issues": 1,
                "analytics_rows_included": False,
                "run_issues": {
                    "missing_latest_run": [
                        {
                            "detail": "No completed TRJ ingest run found for this project/location.",
                        }
                    ]
                },
                "results": [],
            }

        analytics_location_id = None if include_all_zones else location_id
        files = _trj_files_for_run(conn, run["trans_id"], analytics_location_id)
        interval_times = _interval_times_for_run(conn, run["trans_id"], analytics_location_id)
        include_rows = _should_include_analytics_rows(files, include_analytics_rows=include_analytics_rows)
        analytics_rows_by_file: dict[str, list[dict[str, Any]]] = {}
        type_code_summaries_by_file: dict[str, dict[str, Any]] = {}
        if include_rows:
            analytics_rows_by_file = _trj_analytics_rows_for_run(
                conn,
                run["trans_id"],
                analytics_location_id,
            )
            valid_type_tokens = _vehicle_type_tokens(conn)
        else:
            type_code_summaries_by_file = _invalid_type_code_summaries_for_run(
                conn,
                run["trans_id"],
                analytics_location_id,
            )
            valid_type_tokens = set()

    capture_times = [
        ts
        for ts in (_coerce_datetime(file_row.get("capture_date")) for file_row in files)
        if ts is not None
    ]
    missing_file_issues = _find_missing_trj_file_windows(capture_times)[:_MAX_ISSUES_PER_SECTION]
    missing_file_labels = _missing_file_interval_labels(missing_file_issues)
    run_issues = {
        "missing_intervals": missing_file_issues,
        "db_missing_intervals": [
            {
                "interval": _fmt_interval(interval),
                "file_name": _find_source_file_for_interval(files, interval),
                "detail": (
                    f"Missing data from {_fmt_time(interval)} to {_fmt_time(interval + _INTERVAL_STEP)}."
                ),
            }
            for interval in _find_missing_interval_datetimes(interval_times)[:_MAX_ISSUES_PER_SECTION]
            if _fmt_interval(interval) not in missing_file_labels
        ],
        "files_without_capture_time": [
            {"file_name": file_row["file_name"], "detail": "TRJ filename did not provide a parseable interval."}
            for file_row in files
            if _coerce_datetime(file_row.get("capture_date")) is None
        ][:_MAX_ISSUES_PER_SECTION],
    }

    results: list[dict[str, Any]] = []
    for file_row in files:
        if include_rows:
            type_summary = _invalid_type_code_summary(
                analytics_rows_by_file.get(file_row["trans_id"], []),
                valid_type_tokens,
            )
        else:
            type_summary = type_code_summaries_by_file.get(
                file_row["trans_id"],
                {
                    "invalid_type_code_count": 0,
                    "invalid_type_codes": [],
                    "missing_type_code_count": 0,
                    "invalid_type_code_detail": "",
                },
            )
        file_row = {**file_row, **type_summary}
        issues = _file_issues(file_row)
        issue_counts = {key: len(value) for key, value in issues.items()}
        total = sum(issue_counts.values())
        capture_date = _coerce_datetime(file_row.get("capture_date"))
        results.append(
            {
                "object_name": file_row["object_name"],
                "file_name": file_row["file_name"],
                "trans_id": file_row["trans_id"],
                "capture_interval": _fmt_interval(capture_date) if capture_date else None,
                "row_count": file_row["row_count"],
                "rows": analytics_rows_by_file.get(file_row["trans_id"], []) if include_rows else [],
                "ok": total == 0,
                "issues": issues,
                "issue_counts": issue_counts,
            }
        )

    files_with_issues = sum(1 for row in results if not row["ok"])
    file_issue_total = sum(sum(row["issue_counts"].values()) for row in results)
    run_issue_total = sum(len(value) for value in run_issues.values())

    response = {
        "ok": files_with_issues == 0 and run_issue_total == 0 and bool(files),
        "project_code": project_code,
        "location_id": location_id,
        "run_trans_id": run["trans_id"],
        "run_created_at": run["created_at"],
        "available_runs": available_runs,
        "files_checked": len(files),
        "files_with_issues": files_with_issues,
        "total_issues": file_issue_total + run_issue_total,
        "analytics_rows_included": include_rows,
        "run_issues": run_issues,
        "results": results,
    }

    # The combined multi-zone validation is useful for the uploader's "All"
    # view, but a selected zone must be validated independently. Explorer does
    # exactly that by filtering on the requested location before calculating
    # missing-file windows and file-level issues. Preserve those per-zone
    # results alongside the aggregate response so the uploader can use the
    # same scope without issuing another request whenever the filter changes.
    configured_locations = [str(value).strip() for value in (location_ids or []) if str(value).strip()]
    if include_all_zones and len(configured_locations) > 1:
        response["zone_validations"] = {
            str(zone_index): validate_latest_trj_job_trans(
                project_code=project_code,
                location_id=zone_location_id,
                run_trans_id=run["trans_id"],
                include_analytics_rows=include_rows,
            )
            for zone_index, zone_location_id in enumerate(configured_locations)
        }

    return response
