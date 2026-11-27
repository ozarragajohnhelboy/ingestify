"""Database-only validation for latest TRJ ingest rows in tbl_job_trans."""

from __future__ import annotations

import ast
import json
import re
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import text as _sa_text
from sqlalchemy.exc import SQLAlchemyError

from app.db import get_engine
from app.trj.alg_class_counts import ClassCounts, add_class_counts
from app.trj.alg_class_save import (
    CLASS_PAYLOAD_PREFIX,
    check_class_volume,
    class_rows_for_save,
    fetch_saved_class_intervals,
    normalize_class_intervals,
)
from app.bt.bt_parse import floor_to_15_min
from app.bt.bt_trans_object import sql_coalesce_speed
from app.services.location_index import sql_location_index_equals, sql_path_contains_project_location
from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED
from app.trj.trj_object_selection import TRJ_BEST_OBJECT_LATERAL_SQL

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


def _exclude_data_covered_missing_file_slots(
    issues: list[dict[str, Any]],
    interval_times: list[datetime],
) -> list[dict[str, Any]]:
    """Keep missing-file slots only when the run has no transaction data there."""
    data_intervals = {_fmt_interval(ts) for ts in interval_times}
    filtered: list[dict[str, Any]] = []
    for issue in issues:
        covered = issue.get("covered_intervals")
        if not isinstance(covered, list) or not covered:
            covered = [str(issue.get("interval") or "")]
        uncovered = [str(label) for label in covered if str(label) not in data_intervals]
        if not uncovered:
            continue
        if len(uncovered) == len(covered):
            filtered.append(issue)
            continue
        filtered.append(
            {
                **issue,
                "covered_intervals": uncovered,
                "detail": f"Missing TRJ data for interval(s): {', '.join(uncovered)}.",
            }
        )
    return filtered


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
            f"""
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
            LEFT JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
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
            f"""
            SELECT DISTINCT {_TRJ_EVENT_MINUTE_SQL} AS interval_start
            FROM tbl_job_trans t
            JOIN dim_job_trans d ON d.trans_id = t.trans_id
            JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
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
            ORDER BY interval_start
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
              t.zone_index,
              loc.loc_index
            FROM dim_job_trans d
            JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
            LEFT JOIN dim_loc loc ON loc.loc_id = t.loc_id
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
            GROUP BY d.trans_id, {_TRJ_EVENT_MINUTE_SQL}, o.movement, o.entry_name, o.exit_name, o.types, t.zone_index, loc.loc_index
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
                "loc_index": str(row[9]).strip() if len(row) > 9 and row[9] is not None and str(row[9]).strip() else None,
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
              t.zone_index,
              loc.loc_index
            FROM dim_job_trans d
            JOIN tbl_job_trans t ON t.trans_id = d.trans_id
            JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
            LEFT JOIN dim_loc loc ON loc.loc_id = t.loc_id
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
            GROUP BY {_TRJ_EVENT_MINUTE_SQL}, o.movement, o.entry_name, o.exit_name, o.types, t.zone_index, loc.loc_index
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
                "loc_index": str(row[8]).strip() if len(row) > 8 and row[8] is not None and str(row[8]).strip() else None,
            }
        )
    return aggregated


def fetch_alg_report_intervals(
    *,
    project_code: str,
    location_id: str,
    dates: list[str],
    movements: list[str],
    run_trans_id: str | None = None,
    include_class_counts: bool = False,
) -> dict[str, Any]:
    """Build ALG's 15-minute movement counts independently from TRJ chart data."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")

    requested_dates = sorted({date.fromisoformat(value) for value in dates})
    if not requested_dates:
        raise ValueError("At least one ALG report date is required.")
    requested_movements = list(
        dict.fromkeys(
            str(value or "").strip().upper()
            for value in movements
            if str(value or "").strip()
        )
    )
    if not requested_movements:
        raise ValueError("At least one ALG report movement is required.")

    interval_counts: dict[datetime, dict[str, int]] = {}
    class_counts: ClassCounts = {}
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
                "intervals": [],
            }

        date_params = {f"alg_date_{index}": value.isoformat() for index, value in enumerate(requested_dates)}
        date_placeholders = ", ".join(
            f"CAST(:alg_date_{index} AS date)" for index in range(len(requested_dates))
        )
        movement_params = {
            f"alg_movement_{index}": value
            for index, value in enumerate(requested_movements)
        }
        movement_placeholders = ", ".join(
            f":alg_movement_{index}" for index in range(len(requested_movements))
        )
        rows = conn.execute(
            text(
                f"""
                SELECT
                  {_TRJ_EVENT_MINUTE_SQL} AS interval_start,
                  UPPER(BTRIM(o.movement)) AS movement,
                  o.types,
                  SUM(COALESCE(o.count_value, 0)) AS count_value
                FROM dim_job_trans d
                JOIN tbl_job_trans t ON t.trans_id = d.trans_id
                JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
                WHERE d.parent_trans_id = CAST(:run_trans_id AS uuid)
                  AND d.trans_type = 'source_file'
                  AND d.source = 'trj'
                  AND t.interval_start IS NOT NULL
                  AND UPPER(BTRIM(o.movement)) IN ({movement_placeholders})
                  AND CAST(({_TRJ_EVENT_MINUTE_SQL}) AS date) IN ({date_placeholders})
                  AND EXISTS (
                    SELECT 1
                    FROM dim_loc l
                    WHERE l.loc_id = t.loc_id
                      AND __TRJ_LOC_INDEX_EQ__
                  )
                GROUP BY {_TRJ_EVENT_MINUTE_SQL}, UPPER(BTRIM(o.movement)), o.types
                ORDER BY interval_start, UPPER(BTRIM(o.movement))
                """
            ),
            {
                "run_trans_id": run["trans_id"],
                "location_id": location_id,
                **date_params,
                **movement_params,
            },
        ).fetchall()

        for event_start, movement, type_value, count_value in rows:
            if not isinstance(event_start, datetime):
                continue
            type_tokens = _type_tokens_from_value(type_value)
            has_bike_type = False
            is_fhwa_class = False
            for token in type_tokens:
                if re.fullmatch(r"FHWA\d+", token):
                    is_fhwa_class = True
                    break
                if "BIKE" in token:
                    has_bike_type = True
            if has_bike_type and not is_fhwa_class:
                continue

            interval_start = event_start.replace(
                minute=(event_start.minute // 15) * 15,
                second=0,
                microsecond=0,
            )
            counts = interval_counts.setdefault(
                interval_start,
                {code: 0 for code in requested_movements},
            )
            counts[str(movement or "").strip().upper()] += int(count_value or 0)
            if include_class_counts:
                add_class_counts(
                    class_counts,
                    interval_start,
                    str(movement or "").strip().upper(),
                    type_tokens,
                    int(count_value or 0),
                )

        if not interval_counts:
            return {
                "ok": True,
                "project_code": project_code,
                "location_id": location_id,
                "run_trans_id": str(run["trans_id"]),
                "intervals": [],
            }

        intervals = []
        for requested_date in requested_dates:
            date_times = [value for value in interval_counts if value.date() == requested_date]
            if not date_times:
                continue
            interval_start = min(date_times)
            last_interval = max(date_times)
            while interval_start <= last_interval:
                counts = interval_counts.get(
                    interval_start,
                    {code: 0 for code in requested_movements},
                )
                interval = {
                    "interval_start": interval_start.isoformat(),
                    "movement_counts": counts,
                }
                if include_class_counts:
                    interval["class_counts"] = class_counts.get(interval_start, {})
                intervals.append(interval)
                interval_start += _INTERVAL_STEP

    return {
        "ok": True,
        "project_code": project_code,
        "location_id": location_id,
        "run_trans_id": str(run["trans_id"]),
        "intervals": intervals,
    }


def _alg_report_save_target(
    conn: Any,
    *,
    project_code: str,
    location_id: str,
    run_trans_id: str,
) -> tuple[str, str]:
    """Return the TRJ run and dim_loc UUID used to write tbl_deliv_* rows.

    ALG counts are saved against the location ID on the report, not against
    TRJ event rows. A typed location can have no trajectories and still receive
    the finished report.
    """
    run = conn.execute(
        text(
            """
            SELECT d.trans_id::text, d.proj_id::text
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE d.trans_id = CAST(:run_trans_id AS uuid)
              AND d.trans_type = 'trj_ingest_run'
              AND d.source = 'trj_upload_app'
              AND p.project_code = :project_code
              AND COALESCE(d.payload->'extra_params'->>'project_id', p.project_code) = :project_code
            """
        ),
        {"run_trans_id": run_trans_id, "project_code": project_code},
    ).fetchone()
    if not run:
        raise ValueError("The selected TRJ run does not contain this project.")

    actual_run_trans_id, proj_id = run
    loc_rows = conn.execute(
        text(
            """
            SELECT l.loc_id::text
            FROM dim_loc l
            WHERE l.proj_id = CAST(:proj_id AS uuid)
              AND __TRJ_LOC_INDEX_EQ__
            ORDER BY l.created_at ASC
            """
        ),
        {"proj_id": proj_id, "location_id": location_id},
    ).fetchall()
    if not loc_rows:
        raise ValueError(f"Location {location_id} is not in this project.")
    if len(loc_rows) != 1:
        raise ValueError("The selected location maps to more than one database location ID.")
    return actual_run_trans_id, loc_rows[0][0]


def save_alg_report_intervals(
    *,
    project_code: str,
    location_id: str,
    run_trans_id: str,
    intervals: list[dict[str, Any]],
    created_by: str | None,
    class_intervals: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Replace the finished ALG report for the given TRJ run and location.

    With class_intervals, the volume follows the class review: accepted class rows set their
    movement's volume, so the volume rows are checked against the class rows, not a volume decision.
    """
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")
    from app.trj.alg_volume_edit import validate_volume_edits

    class_review = class_intervals is not None

    normalized_intervals: list[dict[str, Any]] = []
    seen_intervals: set[datetime] = set()

    def normalize_counts(raw_counts: Any, *, allow_blank: bool = False) -> dict[str, int | None]:
        counts: dict[str, int | None] = {}
        for raw_movement, raw_count in (raw_counts or {}).items():
            movement = str(raw_movement or "").strip().upper()
            if not movement:
                raise ValueError("ALG report movement names cannot be blank.")
            if raw_count is None and allow_blank:
                counts[movement] = None
                continue
            if isinstance(raw_count, bool):
                raise ValueError(f"ALG report count for {movement} must be a whole number.")
            try:
                count_value = int(raw_count)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"ALG report count for {movement} must be a whole number.") from exc
            if count_value < 0 or str(raw_count).strip() not in {str(count_value), f"{count_value}.0"}:
                raise ValueError(f"ALG report count for {movement} must be a non-negative whole number.")
            counts[movement] = count_value
        return counts

    for item in intervals:
        raw_interval = item.get("interval_start")
        if isinstance(raw_interval, datetime):
            interval_start = raw_interval
        else:
            try:
                interval_start = datetime.fromisoformat(str(raw_interval))
            except (TypeError, ValueError) as exc:
                raise ValueError(f"Invalid ALG report interval: {raw_interval}") from exc
        if interval_start in seen_intervals:
            raise ValueError(f"Duplicate ALG report interval: {interval_start.isoformat()}")
        seen_intervals.add(interval_start)

        movement_counts = normalize_counts(item.get("movement_counts"))
        original_algorithm_counts = normalize_counts(item.get("original_algorithm_counts"))
        raw_original_movements = item.get("original_trj_movements") or {}
        original_trj_movements: dict[str, str] = {}
        for raw_movement, raw_original_movement in raw_original_movements.items():
            movement = str(raw_movement or "").strip().upper()
            original_movement = str(raw_original_movement or "").strip().upper()
            if not movement or not original_movement:
                raise ValueError("Original TRJ movement names cannot be blank.")
            if movement not in movement_counts:
                raise ValueError(f"Original TRJ movement mapping contains unknown movement {movement}.")
            original_trj_movements[movement] = original_movement
        for movement in movement_counts:
            original_trj_movements.setdefault(movement, movement)
        movement_changed = any(
            original_trj_movements[movement] != movement for movement in movement_counts
        )
        manual_counts = normalize_counts(item.get("manual_counts"), allow_blank=True)
        review_decision = item.get("review_decision")
        if review_decision not in {None, "accepted", "rejected"}:
            raise ValueError("ALG report review decision must be accepted or rejected.")
        if not movement_counts or not original_algorithm_counts:
            raise ValueError("Each ALG report interval must contain at least one movement count.")
        if set(movement_counts) != set(original_algorithm_counts):
            raise ValueError("Original and saved algorithm movements must match.")
        has_manual_counts = any(value is not None for value in manual_counts.values())
        if has_manual_counts and not class_review and review_decision not in {"accepted", "rejected"}:
            raise ValueError("Rows with manual counts must be accepted or rejected before saving.")
        for movement in movement_counts:
            original_count = original_algorithm_counts[movement]
            manual_count = manual_counts.get(movement)
            expected_count = (
                manual_count
                if review_decision == "accepted" and manual_count is not None
                else original_count
            )
            if not class_review and not item.get("applied_volume_edits") and movement_counts[movement] != expected_count:
                raise ValueError(f"Saved {movement} count does not match its review decision.")
        normalized_intervals.append(
            {
                "interval_start": interval_start,
                "movement_counts": movement_counts,
                "original_trj_movements": original_trj_movements,
                "movement_changed": movement_changed,
                "original_algorithm_counts": original_algorithm_counts,
                "manual_counts": manual_counts,
                "applied_volume_edits": item.get("applied_volume_edits", []),
                "review_decision": review_decision,
            }
        )

    if not normalized_intervals:
        raise ValueError("At least one ALG report interval is required.")
    normalized_class_intervals = normalize_class_intervals(class_intervals or [])
    before_volume_edits = validate_volume_edits(normalized_intervals, normalized_class_intervals, class_review)
    if class_review:
        check_class_volume(before_volume_edits, normalized_class_intervals)

    payload_prefix = '{"source":"alg_report",'
    parent_rows: list[dict[str, Any]] = []
    object_rows: list[dict[str, Any]] = []

    with engine.begin() as conn:
        actual_run_trans_id, loc_id = _alg_report_save_target(
            conn,
            project_code=project_code,
            location_id=location_id,
            run_trans_id=run_trans_id,
        )
        movements = sorted(
            {
                movement
                for item in normalized_intervals
                for movement in item["movement_counts"]
            }
        )
        movement_pairs = conn.execute(
            text(
                f"""
                SELECT
                  UPPER(BTRIM(o.movement)) AS movement,
                  NULLIF(UPPER(BTRIM(o.entry_name)), '') AS entry_name,
                  NULLIF(UPPER(BTRIM(o.exit_name)), '') AS exit_name,
                  o.types,
                  SUM(COALESCE(o.count_value, 0)) AS movement_count,
                  COUNT(*) AS row_count
                FROM dim_job_trans f
                JOIN tbl_job_trans t ON t.trans_id = f.trans_id
                JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
                WHERE f.parent_trans_id = CAST(:run_trans_id AS uuid)
                  AND f.trans_type = 'source_file'
                  AND f.source = 'trj'
                  AND t.loc_id = CAST(:loc_id AS uuid)
                  AND UPPER(BTRIM(o.movement)) = ANY(CAST(:movements AS text[]))
                  AND NULLIF(BTRIM(o.entry_name), '') IS NOT NULL
                  AND NULLIF(BTRIM(o.exit_name), '') IS NOT NULL
                GROUP BY 1, 2, 3, 4
                ORDER BY movement, movement_count DESC, row_count DESC, entry_name, exit_name
                """
            ),
            {
                "run_trans_id": actual_run_trans_id,
                "loc_id": loc_id,
                "movements": movements,
            },
        ).fetchall()
        pair_weights: dict[str, dict[tuple[str, str], int]] = {}
        for movement, entry_name, exit_name, type_value, movement_count, _row_count in movement_pairs:
            type_tokens = _type_tokens_from_value(type_value)
            has_bike_type = any("BIKE" in token for token in type_tokens)
            is_fhwa_class = any(re.fullmatch(r"FHWA\d+", token) for token in type_tokens)
            if has_bike_type and not is_fhwa_class:
                continue
            normalized_movement = str(movement).strip().upper()
            pair = (str(entry_name).strip(), str(exit_name).strip())
            movement_weights = pair_weights.setdefault(normalized_movement, {})
            movement_weights[pair] = movement_weights.get(pair, 0) + int(movement_count or 0)

        entry_exit_by_movement: dict[str, tuple[str, str]] = {}
        for normalized_movement, movement_weights in pair_weights.items():
            if len(movement_weights) > 1:
                raise ValueError(
                    f"TRJ movement {normalized_movement} maps to multiple entry/exit pairs in this run."
                )
            entry_exit_by_movement[normalized_movement] = next(iter(movement_weights))

        from app.trj.trj_parse import _MOVEMENT_BY_ENTRY_EXIT

        trj_fallback_pairs = {
            movement: (entry_name, exit_name)
            for (entry_name, exit_name), movement in _MOVEMENT_BY_ENTRY_EXIT.items()
        }
        for item in normalized_intervals:
            job_txn_id = uuid.uuid4()
            payload = json.dumps(
                {
                    "source": "alg_report",
                    "version": 1,
                    "movement_changed": item["movement_changed"],
                    "original_trj_movements": item["original_trj_movements"],
                    "original_algorithm_counts": item["original_algorithm_counts"],
                    "manual_counts": item["manual_counts"],
                    "applied_volume_edits": item["applied_volume_edits"],
                    "review_decision": item["review_decision"],
                },
                ensure_ascii=False,
                separators=(",", ":"),
            )
            parent_rows.append(
                {
                    "job_txn_id": job_txn_id,
                    "trans_id": uuid.UUID(actual_run_trans_id),
                    "loc_id": uuid.UUID(loc_id),
                    "interval_start": item["interval_start"],
                    "payload": payload,
                    "created_by": created_by,
                }
            )
            for movement, count_value in item["movement_counts"].items():
                entry_name, exit_name = entry_exit_by_movement.get(
                    movement,
                    trj_fallback_pairs.get(movement, (None, None)),
                )
                object_rows.append(
                    {
                        "trans_obj_id": uuid.uuid4(),
                        "job_txn_id": job_txn_id,
                        "entry_name": entry_name,
                        "exit_name": exit_name,
                        "movement": movement,
                        "vehicle_type_id": None,
                        "count_value": count_value,
                    }
                )

        class_parent_rows, class_object_rows = class_rows_for_save(
            conn,
            normalized_class_intervals,
            trans_id=actual_run_trans_id,
            loc_id=loc_id,
            created_by=created_by,
            entry_exit_for=lambda movement: entry_exit_by_movement.get(
                movement, trj_fallback_pairs.get(movement, (None, None))
            ),
        )
        parent_rows.extend(class_parent_rows)
        object_rows.extend(class_object_rows)

        conn.execute(
            text(
                """
                DELETE FROM tbl_deliv_job_trans
                WHERE trans_id = CAST(:trans_id AS uuid)
                  AND loc_id = CAST(:loc_id AS uuid)
                  AND (
                    payload LIKE :payload_prefix
                    OR payload LIKE :class_prefix
                    OR payload = 'alg_report:v1'
                  )
                """
            ),
            {
                "trans_id": actual_run_trans_id,
                "loc_id": loc_id,
                "payload_prefix": f"{payload_prefix}%",
                "class_prefix": f"{CLASS_PAYLOAD_PREFIX}%",
            },
        )
        conn.execute(
            text(
                """
                INSERT INTO tbl_deliv_job_trans
                    (job_txn_id, trans_id, loc_id, interval_start, payload, created_by)
                VALUES
                    (:job_txn_id, :trans_id, :loc_id, :interval_start, :payload, :created_by)
                """
            ),
            parent_rows,
        )
        conn.execute(
            text(
                """
                INSERT INTO tbl_deliv_object
                    (trans_obj_id, job_txn_id, entry_name, exit_name, movement, vehicle_type_id, count_value)
                VALUES
                    (:trans_obj_id, :job_txn_id, :entry_name, :exit_name, :movement, :vehicle_type_id, :count_value)
                """
            ),
            object_rows,
        )

    return {
        "ok": True,
        "run_trans_id": actual_run_trans_id,
        "location_id": location_id,
        "loc_id": loc_id,
        "intervals_saved": len(parent_rows),
        "movement_counts_saved": len(object_rows),
    }


def fetch_saved_alg_report_intervals(
    *,
    project_code: str,
    location_id: str,
    run_trans_id: str | None = None,
) -> dict[str, Any]:
    """Fetch previously finished ALG report values for the selected TRJ run."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")

    with engine.connect() as conn:
        saved_run = conn.execute(
            text(
                """
                SELECT j.trans_id::text, j.loc_id::text
                FROM tbl_deliv_job_trans j
                JOIN dim_job_trans d ON d.trans_id = j.trans_id
                JOIN dim_proj p ON p.proj_id = d.proj_id
                JOIN dim_loc l ON l.loc_id = j.loc_id AND l.proj_id = p.proj_id
                WHERE d.trans_type = 'trj_ingest_run'
                  AND d.source = 'trj_upload_app'
                  AND p.project_code = :project_code
                  AND COALESCE(d.payload->'extra_params'->>'project_id', p.project_code) = :project_code
                  AND __TRJ_LOC_INDEX_EQ__
                  AND (j.payload LIKE :payload_prefix OR j.payload = 'alg_report:v1')
                GROUP BY j.trans_id, j.loc_id
                ORDER BY
                  CASE
                    WHEN :run_trans_id IS NOT NULL
                     AND LOWER(j.trans_id::text) = LOWER(:run_trans_id)
                    THEN 0 ELSE 1
                  END,
                  MAX(j.created_at) DESC
                LIMIT 1
                """
            ),
            {
                "project_code": project_code,
                "location_id": location_id,
                "run_trans_id": run_trans_id,
                "payload_prefix": '{"source":"alg_report",%',
            },
        ).fetchone()
        if not saved_run:
            return {
                "ok": True,
                "found": False,
                "run_trans_id": None,
                "loc_id": None,
                "intervals": [],
                "movements": [],
            }

        actual_run_trans_id, loc_id = saved_run
        rows = conn.execute(
            text(
                """
                SELECT j.interval_start, j.payload, o.movement, o.count_value
                FROM tbl_deliv_job_trans j
                JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
                WHERE j.trans_id = CAST(:run_trans_id AS uuid)
                  AND j.loc_id = CAST(:loc_id AS uuid)
                  AND (j.payload LIKE :payload_prefix OR j.payload = 'alg_report:v1')
                ORDER BY j.interval_start, o.movement
                """
            ),
            {
                "run_trans_id": actual_run_trans_id,
                "loc_id": loc_id,
                "payload_prefix": '{"source":"alg_report",%',
            },
        ).fetchall()
        class_intervals = fetch_saved_class_intervals(conn, trans_id=actual_run_trans_id, loc_id=loc_id)

    intervals_by_time: dict[str, dict[str, Any]] = {}
    movements: set[str] = set()
    for interval_start, payload_raw, movement_raw, count_value in rows:
        if interval_start is None:
            continue
        interval_key = interval_start.isoformat() if hasattr(interval_start, "isoformat") else str(interval_start)
        movement = str(movement_raw or "").strip().upper()
        if not movement:
            continue
        try:
            payload = json.loads(payload_raw) if payload_raw else {}
        except (TypeError, ValueError, json.JSONDecodeError):
            payload = {}
        interval = intervals_by_time.setdefault(
            interval_key,
            {
                "interval_start": interval_key,
                "movement_counts": {},
                "original_algorithm_counts": payload.get("original_algorithm_counts") or {},
                "movement_changed": bool(payload.get("movement_changed", False)),
                "original_trj_movements": payload.get("original_trj_movements") or {},
                "manual_counts": payload.get("manual_counts") or {},
                "applied_volume_edits": payload.get("applied_volume_edits") or [],
                "review_decision": payload.get("review_decision"),
            },
        )
        interval["movement_counts"][movement] = int(count_value or 0)
        movements.add(movement)

    intervals = list(intervals_by_time.values())
    return {
        "ok": True,
        "found": bool(intervals),
        "run_trans_id": actual_run_trans_id,
        "loc_id": loc_id,
        "intervals": intervals,
        "movements": sorted(movements),
        "class_intervals": class_intervals,
    }


def _invalid_type_code_summaries_for_run(
    conn: Any,
    run_trans_id: str,
    location_id: str | None = None,
) -> dict[str, dict[str, Any]]:
    rows = conn.execute(
        text(
            f"""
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
            LEFT JOIN LATERAL ({TRJ_BEST_OBJECT_LATERAL_SQL}) o ON TRUE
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
    missing_file_issues = _exclude_data_covered_missing_file_slots(
        _find_missing_trj_file_windows(capture_times),
        interval_times,
    )[:_MAX_ISSUES_PER_SECTION]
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
