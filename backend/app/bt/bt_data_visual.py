"""Fetch and shape tbl_job_trans data for the Data Visual chart."""

from __future__ import annotations

import re
import logging
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import text as sa_text
from sqlalchemy.exc import SQLAlchemyError

from app.db import get_engine
from app.ingest.upload_safety import is_infrastructure_error, safe_upload_error
from app.bt.bt_parse import (
    DEFAULT_INTERVAL_MINUTES,
    is_nonstandard_time_format,
    normalize_interval_datetime,
    parse_manual_count_location_index,
    get_manual_count_project_base,
    resolve_manual_count_project_code,
    get_project_base,
)
from app.bt.bt_validate import (
    _interval_minutes_for_trans,
    _interval_time_from_payload,
    _parse_tbl_payload,
)
from app.bt.bt_trans_object import (
    BT_JOB_TRANS_OBJECT_JOIN,
    sql_coalesce_count_value,
    sql_coalesce_movement,
)
from app.bt.bt_paths import _is_day_count_folder, normalize_object_path, normalize_plot_object_name
from app.bt.bt_persist import find_csv_trans_id_by_object_for_project

_SUDDEN_DROP_RATIO = 0.40  # dip: count ≤ 40 % of previous interval (≥60 % drop)
_SUDDEN_DROP_MIN_PREV = 3   # only flag if previous count was at least this value
_SUDDEN_DROP_RECOVERY_RATIO = 0.50  # next interval must reach ≥50 % of pre-drop level
_MAX_INTERVALS = 2000        # hard cap to keep response small
_SERIES_STATEMENT_TIMEOUT_MS = 20000

logger = logging.getLogger(__name__)


def _set_statement_timeout(conn: Any, timeout_ms: int) -> None:
    conn.execute(
        _sql_text("SELECT set_config('statement_timeout', :timeout, false)"),
        {"timeout": f"{int(timeout_ms)}ms" if timeout_ms else "0"},
    )


def _sql_text(statement: str):
    """Static SQL with bound params only — never interpolate untrusted input."""
    # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text
    return sa_text(statement)  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.


def _norm(dt: datetime) -> datetime:
    return normalize_interval_datetime(dt)


def _fmt(dt: datetime) -> str:
    return _norm(dt).strftime("%m/%d/%Y %H:%M")


def catalog_interval_labels(conn: Any, trans_id: str) -> list[str]:
    """Clock times for one file, so All Flow can fill From/To before series load.

    One indexed lookup. A failure leaves the dropdown empty until counts arrive.
    """
    tid = str(trans_id or "").strip()
    if not tid:
        return []
    try:
        with conn.begin():
            conn.execute(_sql_text("SET LOCAL statement_timeout = '5s'"))
            rows = conn.execute(
                _sql_text(
                    """
                    SELECT DISTINCT t.interval_start
                    FROM tbl_job_trans t
                    WHERE t.trans_id = CAST(:tid AS uuid)
                      AND t.interval_start IS NOT NULL
                    ORDER BY t.interval_start
                    LIMIT :lim
                    """
                ),
                {"tid": tid, "lim": _MAX_INTERVALS},
            ).fetchall()
    except Exception:
        return []
    labels: list[str] = []
    seen: set[str] = set()
    for row in rows:
        interval_start = row[0] if row else None
        if not isinstance(interval_start, datetime):
            continue
        label = _fmt(interval_start)
        if label in seen:
            continue
        seen.add(label)
        labels.append(label)
    return labels


def _count_date_source_rows(sources: list) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    for item in sources or []:
        if isinstance(item, str):
            tid = item.strip()
            object_name = ""
        elif isinstance(item, dict):
            tid = str(item.get("trans_id") or "").strip()
            object_name = str(item.get("object_name") or "")
        else:
            continue
        if tid:
            rows.append({"trans_id": tid, "object_name": object_name})
    return rows


def _count_date_sample_key(object_name: str, trans_id: str) -> str:
    """One sample per location. A day folder keeps a second collection apart.

    Cars and Bikes for location 001 share a date, so only one of those files
    is read. Two folders that are both named Day 3 stay apart because the
    path above that folder is part of the key. A file with no location code
    is not grouped with anything else.
    """
    parts = [part for part in normalize_object_path(object_name).split("/") if part]
    if not parts:
        return f"file:{trans_id}"
    loc = parse_manual_count_location_index(parts[-1]) or ""
    if not loc:
        return normalize_object_path(object_name).lower()
    folders = parts[:-1]
    last_day = None
    for index, part in enumerate(folders):
        if _is_day_count_folder(part):
            last_day = index
    if last_day is None:
        return f"loc:{loc}"
    prefix = "/".join(folders[:last_day]).lower()
    return f"day:{prefix}|{folders[last_day].lower()}|{loc}"


def _representative_count_date_ids(rows: list[dict[str, str]]) -> list[str]:
    seen: set[str] = set()
    reps: list[str] = []
    for row in rows:
        key = _count_date_sample_key(row["object_name"], row["trans_id"])
        if key in seen:
            continue
        seen.add(key)
        reps.append(row["trans_id"])
    return reps


def _count_calendar_day(value: Any) -> tuple[int, int, int] | None:
    """Day of a count timestamp as stored, not shifted into UTC.

    06:00 at +08 stays on that date. Converting to UTC would put it on the day before.
    """
    if isinstance(value, datetime):
        ts = _norm(value)
        return (ts.year, ts.month, ts.day)
    if isinstance(value, date):
        return (value.year, value.month, value.day)
    return None


def _format_count_days(days: set[tuple[int, int, int]]) -> list[str]:
    return [
        f"{month}/{day}/{year} 12:00"
        for year, month, day in sorted(days)
    ]


_COUNT_DATE_EDGE_SQL = """
SELECT DISTINCT ON (t.trans_id) t.trans_id, t.interval_start
FROM tbl_job_trans t
WHERE t.trans_id IN (
  SELECT CAST(x AS uuid)
  FROM unnest(string_to_array(:tids, ',')) AS u(x)
)
  AND t.interval_start IS NOT NULL
ORDER BY t.trans_id, t.interval_start
"""

_COUNT_DATE_EDGE_LAST_SQL = """
SELECT DISTINCT ON (t.trans_id) t.trans_id, t.interval_start
FROM tbl_job_trans t
WHERE t.trans_id IN (
  SELECT CAST(x AS uuid)
  FROM unnest(string_to_array(:tids, ',')) AS u(x)
)
  AND t.interval_start IS NOT NULL
ORDER BY t.trans_id, t.interval_start DESC
"""

_COUNT_DATE_SPAN_SQL = """
SELECT t.interval_start
FROM tbl_job_trans t
WHERE t.trans_id IN (
  SELECT CAST(x AS uuid)
  FROM unnest(string_to_array(:tids, ',')) AS u(x)
)
  AND t.interval_start IS NOT NULL
GROUP BY t.interval_start
ORDER BY t.interval_start
"""


def _fetch_count_date_edges(conn: Any, tids: list[str], *, last: bool) -> dict[str, datetime]:
    rows = conn.execute(
        _sql_text(_COUNT_DATE_EDGE_LAST_SQL if last else _COUNT_DATE_EDGE_SQL),
        {"tids": ",".join(tids)},
    ).fetchall()
    edges: dict[str, datetime] = {}
    for row in rows:
        ts = row[1] if row and len(row) > 1 else None
        if isinstance(ts, datetime):
            edges[str(row[0])] = ts
    return edges


def catalog_project_count_dates(conn: Any, sources: list) -> list[str]:
    """Distinct count dates from one file per location and day folder.

    The first and last interval of each representative are enough when that
    file stays on one calendar day. A file whose ends fall on different days
    is the only one whose intervals are read for the days in between.
    """
    reps = _representative_count_date_ids(_count_date_source_rows(sources))
    if not reps:
        return []
    days: set[tuple[int, int, int]] = set()
    try:
        with conn.begin():
            conn.execute(_sql_text("SET LOCAL statement_timeout = '8s'"))
            first = _fetch_count_date_edges(conn, reps, last=False)
            last = _fetch_count_date_edges(conn, reps, last=True)
            spanning: list[str] = []
            for tid in reps:
                start_day = _count_calendar_day(first.get(tid))
                end_day = _count_calendar_day(last.get(tid))
                if start_day is None and end_day is None:
                    continue
                if start_day is not None:
                    days.add(start_day)
                if end_day is not None:
                    days.add(end_day)
                if start_day is not None and end_day is not None and start_day != end_day:
                    spanning.append(tid)
            if spanning:
                span_rows = conn.execute(
                    _sql_text(_COUNT_DATE_SPAN_SQL),
                    {"tids": ",".join(spanning)},
                ).fetchall()
                for row in span_rows:
                    day = _count_calendar_day(row[0] if row else None)
                    if day is not None:
                        days.add(day)
    except Exception:
        return _format_count_days(days)
    return _format_count_days(days)


def _order_intervals_for_display(intervals: list[datetime]) -> list[datetime]:
    """Sort intervals chronologically, clock-aligning single-date outliers.

    Mixed CSV TIME formats (e.g. day-first ``13/4/2025`` beside US ``4/12/2025``)
    can land one row on the wrong calendar day so it sorts to the end while the
    From/To dropdowns only show HH:MM — looks unordered. Only a date that appears
    once is remapped onto the dominant date for ordering. Real multi-day files
    (2+ intervals per day) keep absolute datetime order.
    """
    unique = [iv for iv in intervals if iv is not None]
    if len(unique) <= 1:
        return list(unique)

    counts = Counter(iv.date() for iv in unique)
    dominant_date, dominant_n = counts.most_common(1)[0]

    def sort_key(iv: datetime) -> tuple:
        n = counts[iv.date()]
        # Single stray timestamp only — never collapse a real second survey day.
        if iv.date() != dominant_date and n == 1 and dominant_n >= 2:
            aligned = iv.replace(
                year=dominant_date.year,
                month=dominant_date.month,
                day=dominant_date.day,
            )
            return (aligned, iv)
        return (iv, iv)

    return sorted(unique, key=sort_key)


def _find_trans_ids(
    conn: Any,
    *,
    project_code: str,
    object_names: list[str],
    destination_prefix: str,
) -> dict[str, str]:
    """Return {object_name: trans_id} for all found files."""
    result: dict[str, str] = {}
    for object_name in object_names:
        name = Path(object_name.replace("\\", "/")).name
        if not name.lower().endswith(".csv"):
            continue

        codes: list[str] = []
        file_base = get_manual_count_project_base(name)
        if file_base:
            codes.append(file_base)
        resolved, _ = resolve_manual_count_project_code(name, destination_prefix, file_label="CSV")
        if resolved:
            codes.append(resolved)
        path_base = get_project_base(destination_prefix.replace("/", "-"))
        if path_base:
            codes.append(path_base)
        m = re.search(r"\d{2}-\d{6}", project_code or "")
        if m:
            codes.append(m.group(0))
        if project_code.strip():
            codes.append(project_code.strip())

        trans_id = None
        for code in dict.fromkeys(codes):
            trans_id = find_csv_trans_id_by_object_for_project(
                conn, project_code=code, object_name=object_name
            )
            if trans_id:
                break

        if not trans_id:
            norm_obj = normalize_plot_object_name(object_name)
            for code in dict.fromkeys(codes):
                row = conn.execute(
                    _sql_text("""
                        SELECT d.trans_id::text
                        FROM dim_job_trans d
                        JOIN dim_proj p ON p.proj_id = d.proj_id
                        WHERE p.project_code = :code
                          AND d.file_name = :fn
                          AND d.source = 'csv'
                          AND d.trans_type = 'source_file'
                        ORDER BY d.created_at DESC
                        LIMIT 1
                    """),
                    {"code": code, "fn": name},
                ).fetchone()
                if row:
                    trans_id = row[0]
                    break

        if not trans_id:
            norm_obj = normalize_plot_object_name(object_name)
            row = conn.execute(
                _sql_text("""
                    SELECT trans_id::text
                    FROM dim_job_trans
                    WHERE file_name = :fn
                      AND source = 'csv'
                      AND trans_type = 'source_file'
                      AND payload->>'object_name' = :obj
                    ORDER BY created_at DESC
                    LIMIT 1
                """),
                {"fn": name, "obj": norm_obj},
            ).fetchone()
            if row:
                trans_id = row[0]

        if trans_id:
            result[object_name] = trans_id

    return result


def _get_series_for_trans(conn: Any, trans_id: str) -> list[dict[str, Any]]:
    movement_sql = sql_coalesce_movement()
    count_sql = sql_coalesce_count_value()
    rows = conn.execute(
        _sql_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT t.interval_start, t.payload, {movement_sql} AS movement, {count_sql} AS count_value
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
              AND t.interval_start IS NOT NULL
              AND {movement_sql} IS NOT NULL
            ORDER BY t.interval_start, movement
            LIMIT :lim
            """
        ),
        {"tid": trans_id, "lim": _MAX_INTERVALS * 20},
    ).fetchall()
    out = []
    for interval_start, payload_raw, movement, count_value in rows:
        if not movement:
            continue
        payload = _parse_tbl_payload(payload_raw)
        display_interval = _interval_time_from_payload(payload, interval_start)
        out.append({
            "interval_start": display_interval,
            "time_raw": str(payload.get("time") or "").strip(),
            "movement": str(movement).strip().upper(),
            "count_value": int(count_value) if count_value is not None else None,
        })
    return out


def _detect_sudden_drops(values: list[int | None]) -> list[bool]:
    """Flag V-shaped dips: sharp drop vs previous interval, then recovery on the next.

    Interval i is flagged when:
      - values[i-1] >= _SUDDEN_DROP_MIN_PREV,
      - values[i] <= values[i-1] * _SUDDEN_DROP_RATIO (≥60 % drop vs previous), and
      - values[i+1] > values[i] and values[i+1] >= values[i-1] * _SUDDEN_DROP_RECOVERY_RATIO

    Sustained lows (e.g. 90, 15, 15) are not flagged — only a spike that bounces back.

    Examples (middle interval):
      102, 10, 105 → flagged
      90, 15, 15   → not flagged (next stayed low)
      5, 3, 5      → not flagged (~40 % drop only)
      2, 1, 2      → not flagged
      5, 2, 5      → flagged
    """
    flags = [False] * len(values)
    for i in range(1, len(values) - 1):
        prev = values[i - 1]
        curr = values[i]
        nxt = values[i + 1]
        if prev is None or curr is None or nxt is None:
            continue
        if prev < _SUDDEN_DROP_MIN_PREV:
            continue
        if curr > prev * _SUDDEN_DROP_RATIO:
            continue
        if nxt <= curr:
            continue
        if nxt < prev * _SUDDEN_DROP_RECOVERY_RATIO:
            continue
        flags[i] = True
    return flags


def _series_file_from_rows(
    *,
    object_name: str,
    trans_id: str,
    created_at: Any,
    raw_rows: list[dict[str, Any]],
    interval_minutes: int,
) -> dict[str, Any] | None:
    """Shape one file the same way `/upload/data-visual` does. Empty rows are skipped."""
    if not raw_rows:
        return None

    interval_set: dict[datetime, None] = {}
    nonstandard_by_interval: dict[datetime, bool] = {}
    movement_set: dict[str, None] = {}
    for row in raw_rows:
        iv = row["interval_start"]
        if iv:
            interval_set[iv] = None
            time_raw = str(row.get("time_raw") or "").strip()
            if time_raw and is_nonstandard_time_format(time_raw):
                nonstandard_by_interval[iv] = True
        movement_set[row["movement"]] = None

    intervals_sorted = _order_intervals_for_display(list(interval_set.keys()))
    movements = list(movement_set.keys())
    lookup: dict[str, dict[datetime, int | None]] = {movement: {} for movement in movements}
    for row in raw_rows:
        if row["interval_start"]:
            lookup[row["movement"]][row["interval_start"]] = row["count_value"]

    series: dict[str, dict] = {}
    for movement in movements:
        # Missing movement+interval rows are null (not 0) so the frontend
        # anomaly detector skips gaps like TRJ does for missing files.
        values = [
            lookup[movement][iv] if iv in lookup[movement] else None
            for iv in intervals_sorted
        ]
        series[movement] = {
            "values": values,
            "sudden_drops": _detect_sudden_drops(values),
        }

    return {
        "object_name": object_name,
        "file_name": Path(object_name.replace("\\", "/")).name or object_name,
        "trans_id": trans_id,
        "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
        "interval_minutes": interval_minutes,
        "intervals": [_fmt(iv) for iv in intervals_sorted],
        "nonstandard_time": [bool(nonstandard_by_interval.get(iv)) for iv in intervals_sorted],
        "movements": movements,
        "series": series,
    }


def _interval_minutes_from_payload(payload: dict[str, Any]) -> int | None:
    header = payload.get("header") if isinstance(payload.get("header"), dict) else {}
    for candidate in (payload.get("interval_minutes"), header.get("interval_minutes")):
        try:
            mins = int(candidate)
        except (TypeError, ValueError):
            continue
        if mins > 0:
            return mins
    return None


def _parsed_series_row(interval_start: Any, payload_raw: Any, movement: Any, count_value: Any) -> dict[str, Any] | None:
    if not movement:
        return None
    payload = _parse_tbl_payload(payload_raw)
    return {
        "interval_start": _interval_time_from_payload(payload, interval_start),
        "time_raw": str(payload.get("time") or "").strip(),
        "movement": str(movement).strip().upper(),
        "count_value": int(count_value) if count_value is not None else None,
        "payload": payload,
    }


def load_all_flow_series_files(conn: Any, versions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Counts for every All Flow file in two queries, not one query per CSV.

    Upload charts keep using `get_data_visual_series` (`/upload/data-visual`).
    """
    ids = [str(version.get("trans_id") or "").strip() for version in versions]
    ids = [trans_id for trans_id in ids if trans_id]
    if not ids:
        return []

    movement_sql = sql_coalesce_movement()
    count_sql = sql_coalesce_count_value()
    per_file_limit = _MAX_INTERVALS * 20
    interval_rows = conn.execute(
        _sql_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT trans_id, interval_start, payload, movement, count_value
            FROM (
                SELECT
                  t.trans_id::text AS trans_id,
                  t.interval_start,
                  t.payload,
                  {movement_sql} AS movement,
                  {count_sql} AS count_value,
                  row_number() OVER (
                    PARTITION BY t.trans_id
                    ORDER BY t.interval_start, {movement_sql}
                  ) AS rn
                FROM tbl_job_trans t
                {BT_JOB_TRANS_OBJECT_JOIN}
                WHERE t.trans_id::text = ANY(string_to_array(:tids, ','))
                  AND t.interval_start IS NOT NULL
                  AND {movement_sql} IS NOT NULL
            ) s
            WHERE s.rn <= :lim
            ORDER BY s.trans_id, s.interval_start, s.movement
            """
        ),
        {"tids": ",".join(ids), "lim": per_file_limit},
    ).fetchall()

    rows_by_tid: dict[str, list[dict[str, Any]]] = {}
    minutes_from_rows: dict[str, int] = {}
    for trans_id, interval_start, payload_raw, movement, count_value in interval_rows:
        parsed = _parsed_series_row(interval_start, payload_raw, movement, count_value)
        if not parsed:
            continue
        tid = str(trans_id)
        payload = parsed.pop("payload")
        rows_by_tid.setdefault(tid, []).append(parsed)
        if tid not in minutes_from_rows:
            mins = _interval_minutes_from_payload(payload)
            if mins:
                minutes_from_rows[tid] = mins

    header_rows = conn.execute(
        _sql_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT trans_id::text, payload
            FROM dim_job_trans
            WHERE trans_id::text = ANY(string_to_array(:tids, ','))
            """
        ),
        {"tids": ",".join(ids)},
    ).fetchall()
    minutes_by_tid: dict[str, int] = {}
    for trans_id, payload_raw in header_rows:
        mins = _interval_minutes_from_payload(_parse_tbl_payload(payload_raw))
        if mins:
            minutes_by_tid[str(trans_id)] = mins

    files_out: list[dict[str, Any]] = []
    for version in versions:
        tid = str(version.get("trans_id") or "").strip()
        object_name = str(version.get("object_name") or "").strip()
        if not tid or not object_name:
            continue
        shaped = _series_file_from_rows(
            object_name=object_name,
            trans_id=tid,
            created_at=version.get("created_at"),
            raw_rows=rows_by_tid.get(tid, []),
            interval_minutes=minutes_by_tid.get(tid) or minutes_from_rows.get(tid) or DEFAULT_INTERVAL_MINUTES,
        )
        if shaped:
            files_out.append(shaped)
    return files_out


def get_data_visual_series(
    *,
    project_code: str,
    destination_prefix: str,
    object_names: list[str],
    trans_ids_by_object_name: dict[str, str] | None = None,
    source_files: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build chart series per source file.

    `source_files` ({object_name, trans_id, created_at} dicts) may contain several
    upload versions of the same object_name; unlike `trans_ids_by_object_name` it
    preserves every version so the explorer can offer upload history.
    """
    engine = get_engine()
    if engine is None:
        return {"ok": False, "error": "Database is not configured.", "files": []}

    try:
        conn_ctx = engine.connect()
    except Exception as exc:
        if is_infrastructure_error(exc):
            return {"ok": False, "error": safe_upload_error(exc), "files": []}
        raise

    with conn_ctx as conn:
        if source_files is not None:
            file_versions = [
                (
                    str(entry.get("object_name") or ""),
                    str(entry.get("trans_id") or ""),
                    entry.get("created_at"),
                )
                for entry in source_files
                if entry.get("object_name") and entry.get("trans_id")
            ]
        else:
            trans_map = trans_ids_by_object_name or _find_trans_ids(
                conn,
                project_code=project_code,
                object_names=object_names,
                destination_prefix=destination_prefix,
            )
            file_versions = [(object_name, trans_id, None) for object_name, trans_id in trans_map.items()]

        if not file_versions:
            return {
                "ok": False,
                "error": "No database records found for the uploaded files.",
                "files": [],
            }

        files_out = []
        try:
            _set_statement_timeout(conn, _SERIES_STATEMENT_TIMEOUT_MS)
            for object_name, trans_id, created_at in file_versions:
                try:
                    shaped = _series_file_from_rows(
                        object_name=object_name,
                        trans_id=trans_id,
                        created_at=created_at,
                        raw_rows=_get_series_for_trans(conn, trans_id),
                        interval_minutes=_interval_minutes_for_trans(conn, trans_id),
                    )
                except SQLAlchemyError:
                    logger.warning("data-visual skipped file %s after a database error", object_name)
                    conn.rollback()
                    continue
                if shaped:
                    files_out.append(shaped)
        finally:
            try:
                _set_statement_timeout(conn, 0)
            except SQLAlchemyError:
                conn.rollback()

    return {
        "ok": True,
        "project_code": project_code,
        "files": files_out,
    }
