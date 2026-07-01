"""Post-upload validation of manual-count data in tbl_job_trans (database only)."""

from __future__ import annotations

import ast
import json
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.bt.bt_parse import (
    classify_count_cell,
    count_cell_text,
    find_duplicate_column_header_issues,
    find_duplicate_time_rows,
    find_unknown_count_column_headers,
    find_unknown_count_column_issues,
    find_unparseable_time_rows,
    DEFAULT_INTERVAL_MINUTES,
    get_manual_count_project_base,
    get_project_base,
    iter_manual_count_csv_cells,
    normalize_interval_datetime,
    parse_interval_start,
    resolve_manual_count_project_code,
)
from app.bt.bt_movement_columns import is_plottable_manual_count_column
from app.bt.bt_trans_object import (
    BT_JOB_TRANS_OBJECT_JOIN,
    sql_coalesce_count_value,
    sql_coalesce_movement,
)
from app.bt.bt_paths import normalize_plot_object_name
from app.bt.bt_persist import find_csv_trans_id_by_object_for_project
from app.services.upload_paths import blob_name_for_upload


_MAX_ISSUES_PER_FILE = 40


def _interval_step_minutes(interval_minutes: int | None = None) -> timedelta:
    step = int(interval_minutes or DEFAULT_INTERVAL_MINUTES)
    return timedelta(minutes=max(1, step))


def _norm_interval(dt: datetime) -> datetime:
    return normalize_interval_datetime(dt)


def _fmt_interval(dt: datetime) -> str:
    return _norm_interval(dt).strftime("%m/%d/%Y %H:%M")


def _find_missing_intervals(
    times: list[datetime],
    interval_minutes: int | None = None,
) -> list[str]:
    if len(times) < 2:
        return []
    step = _interval_step_minutes(interval_minutes)
    ordered = sorted({_norm_interval(t) for t in times})
    missing: list[str] = []
    for idx in range(len(ordered) - 1):
        cur = ordered[idx]
        nxt = ordered[idx + 1]
        expected = cur + step
        while expected < nxt:
            missing.append(_fmt_interval(expected))
            expected += step
    return missing


def _find_trans_id(
    conn: Any,
    *,
    project_code: str,
    filename: str,
    object_name: str,
    destination_prefix: str,
) -> str | None:
    name = Path(object_name.replace("\\", "/")).name
    norm_object = normalize_plot_object_name(object_name)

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
    match = re.search(r"\d{2}-\d{6}", project_code or "")
    if match:
        codes.append(match.group(0))
    if project_code.strip():
        codes.append(project_code.strip())

    for code in dict.fromkeys(codes):
        trans_id = find_csv_trans_id_by_object_for_project(
            conn, project_code=code, object_name=norm_object
        )
        if trans_id:
            return trans_id

    for code in dict.fromkeys(codes):
        row = conn.execute(
            text(
                """
                SELECT d.trans_id::text
                FROM dim_job_trans d
                JOIN dim_proj p ON p.proj_id = d.proj_id
                WHERE p.project_code = :code
                  AND d.file_name = :fn
                  AND d.source = 'csv'
                  AND d.trans_type = 'source_file'
                ORDER BY d.created_at DESC
                LIMIT 1
                """
            ),
            {"code": code, "fn": name},
        ).fetchone()
        if row:
            return row[0]

    row = conn.execute(
        text(
            """
            SELECT trans_id::text
            FROM dim_job_trans
            WHERE file_name = :fn
              AND source = 'csv'
              AND trans_type = 'source_file'
              AND payload->>'object_name' = :obj
            ORDER BY created_at DESC
            LIMIT 1
            """
        ),
        {"fn": name, "obj": norm_object},
    ).fetchone()
    if row:
        return row[0]

    return None


def _db_distinct_intervals(conn: Any, trans_id: str) -> list[datetime]:
    rows = conn.execute(
        text(
            """
            SELECT DISTINCT interval_start
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
              AND interval_start IS NOT NULL
            ORDER BY interval_start
            """
        ),
        {"tid": trans_id},
    ).fetchall()
    out: list[datetime] = []
    for (interval_start,) in rows:
        if isinstance(interval_start, datetime):
            out.append(_norm_interval(interval_start))
    return out


def _db_missing_interval_gaps(
    conn: Any,
    trans_id: str,
    interval_minutes: int | None = None,
) -> list[dict[str, str]]:
    times = _db_distinct_intervals(conn, trans_id)
    resolved = interval_minutes or _interval_minutes_for_trans(conn, trans_id)
    return [
        {"interval": gap}
        for gap in _find_missing_intervals(times, resolved)[:_MAX_ISSUES_PER_FILE]
    ]


def _interval_minutes_for_trans(conn: Any, trans_id: str) -> int:
    row = conn.execute(
        text(
            """
            SELECT payload
            FROM dim_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
            LIMIT 1
            """
        ),
        {"tid": trans_id},
    ).fetchone()
    if row:
        payload = _parse_tbl_payload(row[0])
        header = payload.get("header") if isinstance(payload.get("header"), dict) else {}
        for candidate in (
            payload.get("interval_minutes"),
            header.get("interval_minutes"),
        ):
            try:
                mins = int(candidate)
                if mins > 0:
                    return mins
            except (TypeError, ValueError):
                continue

    sample = conn.execute(
        text(
            """
            SELECT payload
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
              AND payload IS NOT NULL
            LIMIT 1
            """
        ),
        {"tid": trans_id},
    ).fetchone()
    if sample:
        payload = _parse_tbl_payload(sample[0])
        try:
            mins = int(payload.get("interval_minutes"))
            if mins > 0:
                return mins
        except (TypeError, ValueError):
            pass
    return DEFAULT_INTERVAL_MINUTES


def _interval_time_from_payload(payload: dict, interval_start: Any) -> datetime | None:
    time_text = str(payload.get("time") or "").strip()
    if time_text:
        parsed = parse_interval_start(time_text)
        if parsed is not None:
            return _norm_interval(parsed)
    if isinstance(interval_start, datetime):
        ts = interval_start
        if ts.tzinfo is not None:
            ts = ts.replace(tzinfo=None)
        return _norm_interval(ts)
    return None


def _csv_missing_intervals_from_db_payload(
    conn: Any,
    trans_id: str,
    interval_minutes: int | None = None,
) -> list[dict[str, str]]:
    """Gaps between distinct CSV TIME values stored in plotted payloads."""
    rows = conn.execute(
        text(
            """
            SELECT DISTINCT ON (interval_start) interval_start, payload
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
              AND interval_start IS NOT NULL
            ORDER BY interval_start
            """
        ),
        {"tid": trans_id},
    ).fetchall()

    times: list[datetime] = []
    for interval_start, payload_raw in rows:
        payload = payload_raw
        if isinstance(payload_raw, str):
            try:
                payload = json.loads(payload_raw)
            except json.JSONDecodeError:
                try:
                    payload = ast.literal_eval(payload_raw)
                except (SyntaxError, ValueError):
                    payload = {}
        if not isinstance(payload, dict):
            payload = {}
        ts = _interval_time_from_payload(payload, interval_start)
        if ts is not None:
            times.append(ts)

    resolved = interval_minutes or _interval_minutes_for_trans(conn, trans_id)
    return [
        {"interval": gap}
        for gap in _find_missing_intervals(times, resolved)[:_MAX_ISSUES_PER_FILE]
    ]


def _parse_tbl_payload(raw: Any) -> dict:
    """Parse tbl_job_trans.payload — column may be text (JSON string) or jsonb."""
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return {}
        try:
            parsed = json.loads(stripped)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            try:
                parsed = ast.literal_eval(stripped)
                return parsed if isinstance(parsed, dict) else {}
            except (SyntaxError, ValueError):
                return {}
    return {}


def _db_plot_has_source_cells(conn: Any, trans_id: str) -> bool:
    """True when plotted rows carry CSV source_row / source_cell in payload (text or jsonb)."""
    rows = conn.execute(
        text(
            """
            SELECT payload
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
              AND payload IS NOT NULL
              AND btrim(payload::text) <> ''
            LIMIT 200
            """
        ),
        {"tid": trans_id},
    ).fetchall()
    for (payload_raw,) in rows:
        payload = _parse_tbl_payload(payload_raw)
        if "source_cell" in payload or payload.get("source_row"):
            return True
    return False


def _source_line_from_payload(payload: dict) -> int | None:
    """1-based spreadsheet row for the CSV TIME data row (Excel/CSV line number)."""
    raw = payload.get("source_line")
    if raw is None:
        return None
    try:
        line = int(raw)
    except (TypeError, ValueError):
        return None
    return line if line > 0 else None


def _cell_issue_fields(
    *,
    payload: dict,
    time_label: str,
    movement_key: str,
    value: str,
) -> dict[str, Any]:
    issue: dict[str, Any] = {
        "time": time_label,
        "column": movement_key,
        "value": value,
    }
    line = _source_line_from_payload(payload)
    if line is not None:
        issue["line"] = line
    return issue


def _raw_cell_from_payload(payload: dict, movement_key: str) -> Any:
    if "source_cell" in payload:
        return payload.get("source_cell")

    source_row = payload.get("source_row")
    if isinstance(source_row, dict):
        if movement_key in source_row:
            return source_row[movement_key]
        for key, value in source_row.items():
            if str(key or "").strip().upper() == movement_key:
                return value
    return ""


def _dedupe_cell_issues(
    items: list[dict[str, str]],
    *,
    key_fields: tuple[str, ...],
) -> list[dict[str, str]]:
    seen: set[tuple[str, ...]] = set()
    out: list[dict[str, str]] = []
    for item in items:
        key = tuple(str(item.get(field) or "") for field in key_fields)
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
        if len(out) >= _MAX_ISSUES_PER_FILE:
            break
    return out


def _merge_cell_issue_lists(
    *lists: list[dict[str, str]],
    key_fields: tuple[str, ...] = ("time", "column"),
) -> list[dict[str, str]]:
    merged: list[dict[str, str]] = []
    for items in lists:
        merged.extend(items)
    return _dedupe_cell_issues(merged, key_fields=key_fields)


def _cell_issues_from_csv_bytes(
    file_bytes: bytes,
    *,
    object_name: str,
) -> tuple[
    list[dict[str, str]],
    list[dict[str, str]],
    list[dict[str, str]],
    list[dict[str, str]],
]:
    """Scan raw CSV cells (including non-plottable values skipped at DB insert)."""
    del object_name  # kept for call-site parity with GCS helpers
    data_rows = [
        {
            "interval_start": interval_start,
            "movement": movement_key,
            "payload": {
                "time": time_str,
                "source_cell": source_cell,
                "source_line": line_no,
                "source_row": source_row,
            },
        }
        for line_no, time_str, interval_start, movement_key, source_cell, source_row, _headers in iter_manual_count_csv_cells(
            file_bytes
        )
    ]
    empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells, _missing = (
        _cell_issues_from_plot_rows(data_rows)
    )
    return empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells


def _cell_issues_from_plot_rows(data_rows: list[dict[str, Any]]) -> tuple[
    list[dict[str, str]],
    list[dict[str, str]],
    list[dict[str, str]],
    list[dict[str, str]],
    list[dict[str, str]],
]:
    empty_cells: list[dict[str, str]] = []
    decimal_count_cells: list[dict[str, str]] = []
    negative_count_cells: list[dict[str, str]] = []
    invalid_numeric_cells: list[dict[str, str]] = []
    seen_empty: set[tuple[str, str]] = set()
    seen_decimal: set[tuple[str, str]] = set()
    seen_negative: set[tuple[str, str]] = set()
    seen_invalid: set[tuple[str, str]] = set()
    interval_times: list[datetime] = []
    seen_intervals: set[datetime] = set()

    interval_minutes = DEFAULT_INTERVAL_MINUTES
    for row in data_rows:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        try:
            mins = int(payload.get("interval_minutes"))
            if mins > 0:
                interval_minutes = mins
                break
        except (TypeError, ValueError):
            continue

    for row in data_rows:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        movement_key = str(row.get("movement") or "").strip().upper()
        if not movement_key:
            continue
        if not is_plottable_manual_count_column(movement_key):
            continue

        raw_cell = _raw_cell_from_payload(payload, movement_key)
        cell = count_cell_text(raw_cell)
        interval_start = row.get("interval_start")
        time_label = (
            str(payload.get("time") or "").strip()
            or (
                interval_start.strftime("%m/%d/%Y %H:%M")
                if isinstance(interval_start, datetime)
                else str(interval_start or "")
            )
        )
        kind = classify_count_cell(raw_cell)
        key = (time_label, movement_key)

        if kind == "empty":
            if key not in seen_empty and len(empty_cells) < _MAX_ISSUES_PER_FILE:
                seen_empty.add(key)
                empty_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value="",
                    )
                )
        elif kind == "decimal":
            if key not in seen_decimal and len(decimal_count_cells) < _MAX_ISSUES_PER_FILE:
                seen_decimal.add(key)
                decimal_count_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value=cell,
                    )
                )
        elif kind == "negative":
            if key not in seen_negative and len(negative_count_cells) < _MAX_ISSUES_PER_FILE:
                seen_negative.add(key)
                negative_count_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value=cell,
                    )
                )
        elif kind == "invalid":
            if key not in seen_invalid and len(invalid_numeric_cells) < _MAX_ISSUES_PER_FILE:
                seen_invalid.add(key)
                invalid_numeric_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value=cell,
                    )
                )

        ts = _interval_time_from_payload(payload, interval_start)
        if ts is not None and ts not in seen_intervals:
            seen_intervals.add(ts)
            interval_times.append(ts)

    missing_intervals = [
        {"interval": gap}
        for gap in _find_missing_intervals(interval_times, interval_minutes)[:_MAX_ISSUES_PER_FILE]
    ]
    return empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells, missing_intervals


def _invalid_time_rows_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for item in find_unparseable_time_rows(file_bytes)[:_MAX_ISSUES_PER_FILE]:
        line = item.get("line")
        time_val = str(item.get("time") or "").strip()
        if not time_val:
            continue
        issue: dict[str, str] = {"time": time_val, "column": "TIME"}
        if line is not None:
            issue["line"] = int(line)
        out.append(issue)
    return out


def _unknown_columns_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    return [
        {
            "column": str(item.get("column") or "").strip(),
            "line": int(item["line"]),
            "detail": "Unknown column (not plotted to database)",
        }
        for item in find_unknown_count_column_issues(file_bytes)[:_MAX_ISSUES_PER_FILE]
        if str(item.get("column") or "").strip() and item.get("line") is not None
    ]


def _duplicate_column_headers_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    return [
        {
            "column": str(item.get("column") or "").strip(),
            "line": int(item["line"]),
            "detail": str(item.get("detail") or "Duplicate column header").strip(),
        }
        for item in find_duplicate_column_header_issues(file_bytes)[:_MAX_ISSUES_PER_FILE]
        if str(item.get("column") or "").strip() and item.get("line") is not None
    ]


def _duplicate_time_rows_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for item in find_duplicate_time_rows(file_bytes)[:_MAX_ISSUES_PER_FILE]:
        issue: dict[str, str] = {
            "time": str(item.get("time") or "").strip(),
            "column": "TIME",
            "detail": str(item.get("detail") or "Duplicate TIME (not plotted to database)").strip(),
        }
        line = item.get("line")
        if line is not None:
            issue["line"] = int(line)
        if issue["time"]:
            out.append(issue)
    return out


def _db_unknown_movements(conn: Any, trans_id: str) -> list[dict[str, str]]:
    movement_sql = sql_coalesce_movement()
    rows = conn.execute(
        text(
            f"""
            SELECT DISTINCT {movement_sql} AS movement
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
              AND {movement_sql} IS NOT NULL
            ORDER BY movement
            LIMIT :limit
            """
        ),
        {"tid": trans_id, "limit": _MAX_ISSUES_PER_FILE * 4},
    ).fetchall()
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for (movement,) in rows:
        key = str(movement or "").strip().upper()
        if not key or key in seen or is_plottable_manual_count_column(key):
            continue
        seen.add(key)
        out.append(
            {
                "column": key,
                "detail": "Unknown column in database (re-upload to drop)",
            }
        )
        if len(out) >= _MAX_ISSUES_PER_FILE:
            break
    return out


def _try_gcs_csv_bytes(*, destination_prefix: str, object_name: str) -> bytes | None:
    from app.services.gcs_client import download_blob_bytes

    settings = get_settings()
    bucket = (settings.gcs_bucket_name or "").strip()
    if not bucket:
        return None
    blob_name = blob_name_for_upload(destination_prefix, object_name)
    try:
        return download_blob_bytes(bucket, blob_name, for_bt_upload=True)
    except Exception:
        return None


def _try_gcs_csv_issues(*, destination_prefix: str, object_name: str) -> dict[str, list[dict[str, str]]] | None:
    file_bytes = _try_gcs_csv_bytes(destination_prefix=destination_prefix, object_name=object_name)
    if file_bytes is None:
        return None
    try:
        empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells = _cell_issues_from_csv_bytes(
            file_bytes, object_name=object_name
        )
        invalid_time_rows = _invalid_time_rows_from_bytes(file_bytes)
        unknown_columns = _unknown_columns_from_bytes(file_bytes)
        duplicate_time_rows = _duplicate_time_rows_from_bytes(file_bytes)
        duplicate_column_headers = _duplicate_column_headers_from_bytes(file_bytes)
    except Exception:
        return None
    return {
        "empty_cells": empty_cells,
        "decimal_count_cells": decimal_count_cells,
        "negative_count_cells": negative_count_cells,
        "invalid_numeric_cells": invalid_numeric_cells,
        "invalid_time_rows": invalid_time_rows,
        "unknown_columns": unknown_columns,
        "duplicate_time_rows": duplicate_time_rows,
        "duplicate_column_headers": duplicate_column_headers,
    }


def _db_null_counts(conn: Any, trans_id: str) -> list[dict[str, str]]:
    movement_sql = sql_coalesce_movement()
    count_sql = sql_coalesce_count_value()
    rows = conn.execute(
        text(
            f"""
            SELECT t.interval_start, {movement_sql} AS movement, t.payload
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
              AND {count_sql} IS NULL
            ORDER BY t.interval_start, movement
            LIMIT :limit
            """
        ),
        {"tid": trans_id, "limit": _MAX_ISSUES_PER_FILE},
    ).fetchall()
    out: list[dict[str, str]] = []
    for interval_start, movement, payload_raw in rows:
        if not movement:
            continue
        payload = _parse_tbl_payload(payload_raw)
        ts = interval_start
        if isinstance(ts, datetime) and ts.tzinfo is not None:
            ts = ts.replace(tzinfo=None)
        interval_label = ts.strftime("%m/%d/%Y %H:%M") if isinstance(ts, datetime) else str(ts)
        time_label = str(payload.get("time") or "").strip() or interval_label
        issue: dict[str, Any] = {
            "interval": interval_label,
            "time": time_label,
            "column": str(movement).strip().upper(),
        }
        line = _source_line_from_payload(payload)
        if line is not None:
            issue["line"] = line
        out.append(issue)
    return out


def _db_payload_cell_issues(
    conn: Any, trans_id: str
) -> tuple[list[dict[str, str]], list[dict[str, str]], list[dict[str, str]], list[dict[str, str]]]:
    """Empty / decimal / negative / non-numeric source cells from plotted payload (trans_object-aware)."""
    movement_sql = sql_coalesce_movement()
    count_sql = sql_coalesce_count_value()
    rows = conn.execute(
        text(
            f"""
            SELECT t.interval_start, {movement_sql} AS movement, {count_sql} AS count_value, t.payload
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
            ORDER BY t.interval_start, movement
            LIMIT 5000
            """
        ),
        {"tid": trans_id},
    ).fetchall()

    empty_cells: list[dict[str, str]] = []
    decimal_count_cells: list[dict[str, str]] = []
    negative_count_cells: list[dict[str, str]] = []
    invalid_numeric_cells: list[dict[str, str]] = []
    seen_empty: set[tuple[str, str]] = set()
    seen_decimal: set[tuple[str, str]] = set()
    seen_negative: set[tuple[str, str]] = set()
    seen_invalid: set[tuple[str, str]] = set()

    for interval_start, movement, count_value, payload_raw in rows:
        movement_key = str(movement or "").strip().upper()
        if not movement_key:
            continue

        payload = payload_raw
        if isinstance(payload_raw, str):
            try:
                payload = json.loads(payload_raw)
            except json.JSONDecodeError:
                try:
                    payload = ast.literal_eval(payload_raw)
                except (SyntaxError, ValueError):
                    payload = {}
        if not isinstance(payload, dict):
            continue

        raw_cell = _raw_cell_from_payload(payload, movement_key)
        if raw_cell == "" and count_value is not None:
            raw_cell = count_cell_text(count_value)
        if raw_cell == "" and not payload.get("source_row") and "source_cell" not in payload:
            continue

        cell = count_cell_text(raw_cell)
        ts = interval_start
        if isinstance(ts, datetime) and ts.tzinfo is not None:
            ts = ts.replace(tzinfo=None)
        time_label = (
            str(payload.get("time") or "").strip()
            or (ts.strftime("%m/%d/%Y %H:%M") if isinstance(ts, datetime) else str(ts))
        )

        kind = classify_count_cell(raw_cell)
        key = (time_label, movement_key)

        if kind == "empty":
            if key not in seen_empty and len(empty_cells) < _MAX_ISSUES_PER_FILE:
                seen_empty.add(key)
                empty_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value="",
                    )
                )
        elif kind == "decimal":
            if key not in seen_decimal and len(decimal_count_cells) < _MAX_ISSUES_PER_FILE:
                seen_decimal.add(key)
                decimal_count_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value=cell,
                    )
                )
        elif kind == "negative":
            if key not in seen_negative and len(negative_count_cells) < _MAX_ISSUES_PER_FILE:
                seen_negative.add(key)
                negative_count_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value=cell,
                    )
                )
        elif kind == "invalid":
            if key not in seen_invalid and len(invalid_numeric_cells) < _MAX_ISSUES_PER_FILE:
                seen_invalid.add(key)
                invalid_numeric_cells.append(
                    _cell_issue_fields(
                        payload=payload,
                        time_label=time_label,
                        movement_key=movement_key,
                        value=cell,
                    )
                )

    return empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells


def validate_job_trans_file(
    *,
    project_code: str,
    destination_prefix: str,
    object_name: str,
) -> dict[str, Any]:
    """Validate one plotted manual-count file (tbl_job_trans; GCS fallback for legacy plots)."""
    name = Path(object_name.replace("\\", "/")).name
    if not name.lower().endswith(".csv"):
        return {
            "object_name": object_name,
            "file_name": name,
            "ok": True,
            "skipped": True,
            "skip_reason": "Not a manual-count CSV.",
            "issues": {},
            "issue_counts": {},
        }

    engine = get_engine()
    if engine is None:
        return {
            "object_name": object_name,
            "file_name": name,
            "ok": False,
            "skipped": True,
            "skip_reason": "Database is not configured.",
            "issues": {},
            "issue_counts": {},
        }

    with engine.connect() as conn:
        trans_id = _find_trans_id(
            conn,
            project_code=project_code,
            filename=name,
            object_name=object_name,
            destination_prefix=destination_prefix,
        )
        gcs_issues = _try_gcs_csv_issues(
            destination_prefix=destination_prefix,
            object_name=object_name,
        )

        if not trans_id:
            if not gcs_issues:
                return {
                    "object_name": object_name,
                    "file_name": name,
                    "ok": False,
                    "skipped": True,
                    "skip_reason": "No database plot found for this file yet.",
                    "issues": {},
                    "issue_counts": {},
                }
            issues = {
                "missing_intervals": [],
                "empty_cells": list(gcs_issues.get("empty_cells") or []),
                "decimal_count_cells": list(gcs_issues.get("decimal_count_cells") or []),
                "negative_count_cells": list(gcs_issues.get("negative_count_cells") or []),
                "invalid_numeric_cells": list(gcs_issues.get("invalid_numeric_cells") or []),
                "invalid_time_rows": list(gcs_issues.get("invalid_time_rows") or []),
                "unknown_columns": list(gcs_issues.get("unknown_columns") or []),
                "duplicate_time_rows": list(gcs_issues.get("duplicate_time_rows") or []),
                "duplicate_column_headers": list(gcs_issues.get("duplicate_column_headers") or []),
                "null_count_values": [],
                "db_missing_intervals": [],
            }
            issue_counts = {key: len(val) for key, val in issues.items()}
            total_issues = sum(issue_counts.values())
            return {
                "object_name": object_name,
                "file_name": name,
                "trans_id": None,
                "ok": total_issues == 0,
                "skipped": False,
                "issues": issues,
                "issue_counts": issue_counts,
            }

        db_empty, db_decimal, db_negative, db_invalid = _db_payload_cell_issues(conn, trans_id)
        has_db_source = _db_plot_has_source_cells(conn, trans_id)

        if gcs_issues:
            empty_cells = _merge_cell_issue_lists(db_empty, gcs_issues.get("empty_cells") or [])
            decimal_count_cells = _merge_cell_issue_lists(
                db_decimal, gcs_issues.get("decimal_count_cells") or []
            )
            negative_count_cells = _merge_cell_issue_lists(
                db_negative, gcs_issues.get("negative_count_cells") or []
            )
            invalid_numeric_cells = _merge_cell_issue_lists(
                db_invalid, gcs_issues.get("invalid_numeric_cells") or []
            )
            cell_validation_available = True
        elif has_db_source:
            empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells = (
                db_empty,
                db_decimal,
                db_negative,
                db_invalid,
            )
            cell_validation_available = True
        else:
            empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells = (
                db_empty,
                db_decimal,
                db_negative,
                db_invalid,
            )
            cell_validation_available = False

        invalid_time_rows: list[dict[str, str]] = []
        unknown_columns: list[dict[str, str]] = []
        duplicate_time_rows: list[dict[str, str]] = []
        duplicate_column_headers: list[dict[str, str]] = []
        if gcs_issues:
            invalid_time_rows = list(gcs_issues.get("invalid_time_rows") or [])
            unknown_columns = list(gcs_issues.get("unknown_columns") or [])
            duplicate_time_rows = list(gcs_issues.get("duplicate_time_rows") or [])
            duplicate_column_headers = list(gcs_issues.get("duplicate_column_headers") or [])
        elif has_db_source:
            unknown_columns = _db_unknown_movements(conn, trans_id)

        issues = {
            "missing_intervals": [],
            "empty_cells": empty_cells,
            "decimal_count_cells": decimal_count_cells,
            "negative_count_cells": negative_count_cells,
            "invalid_numeric_cells": invalid_numeric_cells,
            "invalid_time_rows": invalid_time_rows,
            "unknown_columns": unknown_columns,
            "duplicate_time_rows": duplicate_time_rows,
            "duplicate_column_headers": duplicate_column_headers,
            "null_count_values": _db_null_counts(conn, trans_id),
            "db_missing_intervals": [],
        }
        if not cell_validation_available:
            issues["validation_incomplete"] = [
                {
                    "detail": (
                        "Could not read uploaded CSV cell data for validation "
                        "(re-upload or check GCS access)."
                    )
                }
            ]

    issue_counts = {key: len(val) for key, val in issues.items()}
    total_issues = sum(issue_counts.values())
    return {
        "object_name": object_name,
        "file_name": name,
        "trans_id": trans_id,
        "ok": total_issues == 0,
        "skipped": False,
        "issues": issues,
        "issue_counts": issue_counts,
    }


def validate_job_trans_batch(
    *,
    project_code: str,
    destination_prefix: str,
    object_names: list[str],
) -> dict[str, Any]:
    """Validate a batch of uploaded manual-count CSV files (database only)."""
    results = [
        validate_job_trans_file(
            project_code=project_code,
            destination_prefix=destination_prefix,
            object_name=name,
        )
        for name in object_names
    ]
    checked = [r for r in results if not r.get("skipped")]
    files_with_issues = sum(1 for r in checked if not r.get("ok"))
    total_issues = sum(sum((r.get("issue_counts") or {}).values()) for r in checked)
    return {
        "ok": files_with_issues == 0 and bool(checked),
        "project_code": project_code,
        "files_checked": len(checked),
        "files_with_issues": files_with_issues,
        "total_issues": total_issues,
        "results": results,
    }
