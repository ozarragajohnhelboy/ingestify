"""Fetch and shape tbl_job_trans data for the Data Visual chart."""

from __future__ import annotations

import re
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.db import get_engine
from app.ingest.upload_safety import is_infrastructure_error, safe_upload_error
from app.bt.bt_parse import (
    DEFAULT_INTERVAL_MINUTES,
    is_nonstandard_time_format,
    normalize_interval_datetime,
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
from app.bt.bt_paths import normalize_plot_object_name
from app.bt.bt_persist import find_csv_trans_id_by_object_for_project

_SUDDEN_DROP_RATIO = 0.40  # dip: count ≤ 40 % of previous interval (≥60 % drop)
_SUDDEN_DROP_MIN_PREV = 3   # only flag if previous count was at least this value
_SUDDEN_DROP_RECOVERY_RATIO = 0.50  # next interval must reach ≥50 % of pre-drop level
_MAX_INTERVALS = 2000        # hard cap to keep response small


def _norm(dt: datetime) -> datetime:
    return normalize_interval_datetime(dt)


def _fmt(dt: datetime) -> str:
    return _norm(dt).strftime("%m/%d/%Y %H:%M")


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
                    text("""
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
                text("""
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
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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
        for object_name, trans_id, created_at in file_versions:
            file_name = Path(object_name.replace("\\", "/")).name
            raw_rows = _get_series_for_trans(conn, trans_id)
            if not raw_rows:
                continue

            # Gather ordered unique intervals and movements
            interval_set: dict[datetime, None] = {}
            nonstandard_by_interval: dict[datetime, bool] = {}
            movement_set: dict[str, None] = {}
            for r in raw_rows:
                iv = r["interval_start"]
                if iv:
                    interval_set[iv] = None
                    time_raw = str(r.get("time_raw") or "").strip()
                    if time_raw and is_nonstandard_time_format(time_raw):
                        nonstandard_by_interval[iv] = True
                movement_set[r["movement"]] = None

            intervals_sorted = _order_intervals_for_display(list(interval_set.keys()))
            movements = list(movement_set.keys())

            # Build {movement: {interval_start: count_value | None}}
            lookup: dict[str, dict[datetime, int | None]] = {m: {} for m in movements}
            for r in raw_rows:
                if r["interval_start"]:
                    lookup[r["movement"]][r["interval_start"]] = r["count_value"]

            # Build series per movement
            series: dict[str, dict] = {}
            for movement in movements:
                # Missing movement+interval rows are null (not 0) so the frontend
                # anomaly detector skips gaps like TRJ does for missing files.
                values = [
                    lookup[movement][iv] if iv in lookup[movement] else None
                    for iv in intervals_sorted
                ]
                drops = _detect_sudden_drops(values)
                series[movement] = {
                    "values": values,
                    "sudden_drops": drops,
                }

            files_out.append({
                "object_name": object_name,
                "file_name": file_name,
                "trans_id": trans_id,
                "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
                "interval_minutes": _interval_minutes_for_trans(conn, trans_id),
                "intervals": [_fmt(iv) for iv in intervals_sorted],
                # Parallel to intervals[] — True when CSV TIME used extended/non-standard format.
                "nonstandard_time": [
                    bool(nonstandard_by_interval.get(iv)) for iv in intervals_sorted
                ],
                "movements": movements,
                "series": series,
            })

    return {
        "ok": True,
        "project_code": project_code,
        "files": files_out,
    }
