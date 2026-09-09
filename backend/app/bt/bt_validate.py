"""Post-upload validation of manual-count data in tbl_job_trans and the uploaded CSV."""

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
    find_blank_column_header_issues,
    find_duplicate_column_header_issues,
    find_duplicate_time_rows,
    find_nonstandard_time_format_rows,
    find_out_of_order_time_rows,
    find_unknown_count_column_headers,
    find_unknown_count_column_issues,
    find_unparseable_time_rows,
    DEFAULT_INTERVAL_MINUTES,
    get_manual_count_project_base,
    get_project_base,
    is_nonstandard_time_format,
    iter_manual_count_csv_cells,
    normalize_interval_datetime,
    parse_interval_start,
    resolve_manual_count_project_code,
)
from app.bt.bt_movement_columns import is_plottable_manual_count_column
from app.bt.bt_trans_object import (
    BT_JOB_TRANS_OBJECT_JOIN,
    sql_coalesce_count_value,
)
from app.bt.bt_paths import normalize_plot_object_name
from app.bt.bt_persist import find_csv_trans_id_by_object_for_project
from app.services.upload_paths import blob_name_for_upload


_MAX_ISSUES_PER_FILE = 500
_MAX_PLOT_ROWS_FOR_VALIDATION = 5000

# Keys surfaced in BT DB Check UI (btDbValidationModel.js BT_ISSUE_SECTIONS).
_BT_DB_CHECK_ISSUE_KEYS = (
    "empty_cells",
    "decimal_count_cells",
    "negative_count_cells",
    "invalid_numeric_cells",
    "invalid_time_rows",
    "unknown_columns",
    "duplicate_time_rows",
    "out_of_order_time_rows",
    "nonstandard_time_format",
    "duplicate_column_headers",
    "blank_column_headers",
    "validation_incomplete",
    "not_plotted_to_db",
)


def _bt_db_check_issue_counts(issues: dict[str, list]) -> dict[str, int]:
    return {key: len(issues.get(key) or []) for key in _BT_DB_CHECK_ISSUE_KEYS}


_NOT_PLOTTED_REASON_LABELS = (
    ("invalid_time_rows", "invalid or missing TIME values"),
    ("duplicate_time_rows", "duplicate TIME rows"),
    ("blank_column_headers", "blank column headers"),
    ("unknown_columns", "unknown / extra columns"),
    ("duplicate_column_headers", "duplicate column headers"),
    ("invalid_numeric_cells", "non-numeric count cells"),
)


def _not_plotted_detail_from_source(source_issues: dict[str, list] | None) -> str:
    """Per-file reason when a CSV was uploaded but never written to tbl_job_trans."""
    reasons = [
        label
        for key, label in _NOT_PLOTTED_REASON_LABELS
        if source_issues and (source_issues.get(key) or [])
    ]
    if reasons:
        return "Not plotted to database: " + "; ".join(reasons) + "."
    return "File was uploaded but not saved to the database."


def _validate_movement_sql() -> str:
    """Movement for DB Check reads: trans_object first, then payload JSON fallback."""
    # tbl_job_trans.payload is stored as text (JSON string) in production — cast before ->>.
    return (
        "COALESCE("
        "NULLIF(TRIM(o.movement), ''), "
        "NULLIF(TRIM((t.payload::jsonb)->>'movement'), '')"
        ")"
    )


def _job_trans_row_count(conn: Any, trans_id: str) -> int:
    row = conn.execute(
        text(
            """
            SELECT COUNT(*)::int
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
            """
        ),
        {"tid": trans_id},
    ).fetchone()
    return int(row[0] or 0) if row else 0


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
    """True when any plotted row carries CSV source_cell / source_row metadata."""
    row = conn.execute(
        text(
            """
            SELECT 1
            FROM tbl_job_trans t
            WHERE t.trans_id = CAST(:tid AS uuid)
              AND t.payload IS NOT NULL
              AND btrim(t.payload::text) <> ''
              AND (
                t.payload::text LIKE '%"source_cell"%'
                OR t.payload::text LIKE '%"source_row"%'
              )
            LIMIT 1
            """
        ),
        {"tid": trans_id},
    ).fetchone()
    return row is not None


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
        detail = str(item.get("detail") or "").strip()
        # Blank TIME is only kept when the source flagged missing required TIME.
        if not time_val and not detail:
            continue
        if not detail:
            loc = f"Row {line}, col A" if line is not None else "col A"
            detail = (
                f'{loc}: Invalid TIME / date format "{time_val}" (row not plotted)'
                if time_val
                else f"{loc}: Missing required TIME value (row not plotted)"
            )
        issue: dict[str, str] = {
            "time": time_val or "(blank)",
            "column": "TIME",
            "detail": detail,
        }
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


def _blank_column_headers_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    return [
        {
            "column": str(item.get("column") or "").strip() or "(blank)",
            "line": int(item["line"]),
            "detail": str(
                item.get("detail") or "Blank column header (counts not plotted)"
            ).strip(),
        }
        for item in find_blank_column_header_issues(file_bytes)[:_MAX_ISSUES_PER_FILE]
        if item.get("line") is not None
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


def _out_of_order_time_rows_from_plot_rows(
    plot_rows: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """TIME rows plotted out of chronological file order (source_line metadata)."""
    by_line: dict[int, dict[str, Any]] = {}
    for row in plot_rows:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        line_raw = payload.get("source_line")
        if line_raw is None:
            continue
        try:
            line_no = int(line_raw)
        except (TypeError, ValueError):
            continue
        if line_no in by_line:
            continue

        interval_start = row.get("interval_start")
        if not isinstance(interval_start, datetime):
            interval_start = parse_interval_start(str(payload.get("time") or ""))
        if interval_start is None:
            continue

        time_label = str(payload.get("time") or "").strip() or _fmt_interval(interval_start)
        by_line[line_no] = {
            "line": line_no,
            "time": time_label,
            "interval_start": _norm_interval(interval_start),
        }

    ordered = [by_line[key] for key in sorted(by_line)]
    out: list[dict[str, str]] = []
    prev_interval: datetime | None = None
    prev_time_label: str | None = None
    for entry in ordered:
        interval_start = entry["interval_start"]
        if prev_interval is not None and interval_start < prev_interval:
            out.append(
                {
                    "line": entry["line"],
                    "time": entry["time"],
                    "column": "TIME",
                    "detail": (
                        f"Out of chronological order (follows {prev_time_label}; "
                        "plotted to database)"
                    ),
                }
            )
            if len(out) >= _MAX_ISSUES_PER_FILE:
                break
        prev_interval = interval_start
        prev_time_label = entry["time"]
    return out


def _nonstandard_time_format_from_plot_rows(
    plot_rows: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """Flag plotted TIME cells that only parse via extended formats."""
    seen_lines: set[int] = set()
    out: list[dict[str, str]] = []
    for row in plot_rows:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        time_label = str(payload.get("time") or "").strip()
        if not time_label or not is_nonstandard_time_format(time_label):
            continue
        line_no: int | None = None
        line_raw = payload.get("source_line")
        if line_raw is not None:
            try:
                line_no = int(line_raw)
            except (TypeError, ValueError):
                line_no = None
        if line_no is not None:
            if line_no in seen_lines:
                continue
            seen_lines.add(line_no)
        issue: dict[str, str] = {
            "time": time_label,
            "column": "TIME",
            "detail": (
                "Non-standard TIME format (day-first date); "
                "plotted to database"
            ),
        }
        if line_no is not None:
            issue["line"] = line_no
        out.append(issue)
        if len(out) >= _MAX_ISSUES_PER_FILE:
            break
    return out


def _out_of_order_time_rows_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for item in find_out_of_order_time_rows(file_bytes)[:_MAX_ISSUES_PER_FILE]:
        issue: dict[str, str] = {
            "time": str(item.get("time") or "").strip(),
            "column": "TIME",
            "detail": str(
                item.get("detail") or "Out of chronological order (plotted to database)"
            ).strip(),
        }
        line = item.get("line")
        if line is not None:
            issue["line"] = int(line)
        if issue["time"]:
            out.append(issue)
    return out


def _nonstandard_time_format_from_bytes(file_bytes: bytes) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for item in find_nonstandard_time_format_rows(file_bytes)[:_MAX_ISSUES_PER_FILE]:
        issue: dict[str, str] = {
            "time": str(item.get("time") or "").strip(),
            "column": "TIME",
            "detail": str(
                item.get("detail") or "Non-standard TIME format (plotted to database)"
            ).strip(),
        }
        line = item.get("line")
        if line is not None:
            issue["line"] = int(line)
        if issue["time"]:
            out.append(issue)
    return out


def bt_db_check_issue_counts(issues: dict[str, list]) -> dict[str, int]:
    """Public wrapper for BT Data Quality issue tallies."""
    return _bt_db_check_issue_counts(issues)


def source_file_issues_from_bytes(
    file_bytes: bytes,
    *,
    object_name: str | None = None,
) -> dict[str, list[dict[str, str]]]:
    """Source-level CSV issues — same categories as post-upload DB Check."""
    name = object_name or ""
    try:
        (
            empty_cells,
            decimal_count_cells,
            negative_count_cells,
            invalid_numeric_cells,
        ) = _cell_issues_from_csv_bytes(file_bytes, object_name=name)
        return {
            "empty_cells": empty_cells,
            "decimal_count_cells": decimal_count_cells,
            "negative_count_cells": negative_count_cells,
            "invalid_numeric_cells": invalid_numeric_cells,
            "invalid_time_rows": _invalid_time_rows_from_bytes(file_bytes),
            "unknown_columns": _unknown_columns_from_bytes(file_bytes),
            "duplicate_time_rows": _duplicate_time_rows_from_bytes(file_bytes),
            "duplicate_column_headers": _duplicate_column_headers_from_bytes(file_bytes),
            "blank_column_headers": _blank_column_headers_from_bytes(file_bytes),
            "out_of_order_time_rows": _out_of_order_time_rows_from_bytes(file_bytes),
            "nonstandard_time_format": _nonstandard_time_format_from_bytes(file_bytes),
        }
    except Exception:
        return {
            "validation_incomplete": [
                {
                    "detail": (
                        "Could not parse the CSV for data quality checks "
                        "(fix format and try again)."
                    )
                }
            ]
        }


def _try_gcs_csv_bytes(*, destination_prefix: str, object_name: str) -> tuple[bytes | None, str | None]:
    """Return (csv_bytes, error_code). error_code is set when a read was attempted and failed."""
    from app.services.gcs_client import download_blob_bytes

    bucket = (get_settings().gcs_bucket_name or "").strip()
    if not bucket:
        return None, None
    blob_name = blob_name_for_upload(destination_prefix, object_name)
    try:
        return download_blob_bytes(bucket, blob_name, for_bt_upload=True), None
    except Exception:
        return None, "download_failed"


def _source_file_issues(
    *,
    destination_prefix: str,
    object_name: str,
) -> dict[str, list[dict[str, str]]] | None:
    """Issues read from the uploaded CSV itself.

    tbl_job_trans only holds rows that survived plotting, so duplicate/invalid TIME rows
    and files skipped entirely are invisible to the database queries. Reading the source
    is the only way DB Check can report them.
    """
    file_bytes, gcs_error = _try_gcs_csv_bytes(
        destination_prefix=destination_prefix, object_name=object_name
    )
    if not file_bytes:
        if gcs_error:
            return {
                "validation_incomplete": [
                    {
                        "detail": (
                            "Could not read the uploaded CSV from storage for source-level "
                            "checks (blank TIME, duplicate TIME, blank headers, etc.)."
                        )
                    }
                ]
            }
        return None
    try:
        return source_file_issues_from_bytes(file_bytes, object_name=object_name)
    except Exception:
        return {
            "validation_incomplete": [
                {
                    "detail": (
                        "Could not parse the uploaded CSV for source-level checks "
                        "(re-upload this file)."
                    )
                }
            ]
        }


def _db_unknown_movements(conn: Any, trans_id: str) -> list[dict[str, str]]:
    movement_sql = _validate_movement_sql()
    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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


def _db_plot_rows_for_validation(conn: Any, trans_id: str) -> tuple[list[dict[str, Any]], bool]:
    """Load plotted tbl_job_trans rows for DB-only cell / interval validation.

    Returns (rows, truncated) where truncated means more than
    ``_MAX_PLOT_ROWS_FOR_VALIDATION`` rows exist for this plot.
    """
    movement_sql = _validate_movement_sql()
    total_row = conn.execute(
        text(
            """
            SELECT COUNT(*)::int
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
            """
        ),
        {"tid": trans_id},
    ).fetchone()
    total_count = int(total_row[0] or 0) if total_row else 0
    truncated = total_count > _MAX_PLOT_ROWS_FOR_VALIDATION

    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT t.interval_start, {movement_sql} AS movement, t.payload
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
            ORDER BY t.interval_start, movement
            LIMIT :limit
            """
        ),
        {"tid": trans_id, "limit": _MAX_PLOT_ROWS_FOR_VALIDATION},
    ).fetchall()
    out: list[dict[str, Any]] = []
    for interval_start, movement, payload_raw in rows:
        payload = _parse_tbl_payload(payload_raw)
        movement_key = str(movement or payload.get("movement") or "").strip().upper()
        if not movement_key:
            continue
        out.append(
            {
                "interval_start": interval_start,
                "movement": movement_key,
                "payload": payload,
            }
        )
    return out, truncated


def _db_null_counts(conn: Any, trans_id: str) -> list[dict[str, str]]:
    movement_sql = _validate_movement_sql()
    count_sql = sql_coalesce_count_value()
    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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
    movement_sql = _validate_movement_sql()
    count_sql = sql_coalesce_count_value()
    rows = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT t.interval_start, {movement_sql} AS movement, {count_sql} AS count_value, t.payload
            FROM tbl_job_trans t
            {BT_JOB_TRANS_OBJECT_JOIN}
            WHERE t.trans_id = CAST(:tid AS uuid)
            ORDER BY t.interval_start, movement
            LIMIT :limit
            """
        ),
        {"tid": trans_id, "limit": _MAX_PLOT_ROWS_FOR_VALIDATION},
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
        payload = _parse_tbl_payload(payload_raw)
        movement_key = str(movement or payload.get("movement") or "").strip().upper()
        if not movement_key:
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


# Issue keys merged from the source CSV, with the dedupe key used against DB findings.
_SOURCE_MERGE_KEYS: dict[str, tuple[str, ...]] = {
    "empty_cells": ("time", "column"),
    "decimal_count_cells": ("time", "column"),
    "negative_count_cells": ("time", "column"),
    "invalid_numeric_cells": ("time", "column"),
    "invalid_time_rows": ("line", "time"),
    "unknown_columns": ("column",),
    "duplicate_time_rows": ("line", "time"),
    "out_of_order_time_rows": ("line", "time"),
    "nonstandard_time_format": ("line", "time"),
    "duplicate_column_headers": ("line", "column"),
    "blank_column_headers": ("line", "column", "detail"),
    "validation_incomplete": ("detail",),
}


def _count_cell_identity(item: dict[str, Any]) -> tuple[str, str]:
    time_label = str(item.get("time") or item.get("interval") or "").strip()
    column = str(item.get("column") or "").strip().upper()
    return time_label, column


def _fold_null_counts_into_empty_cells(merged: dict[str, list]) -> dict[str, list]:
    """Empty CSV cells are stored as NULL, so DB-null is the same finding.

    Decimals are also stored as NULL but already have their own category, so those
    rows stay out of empty_cells. Uncovered DB-only nulls still fold in.
    """
    covered = {
        _count_cell_identity(item)
        for key in ("empty_cells", "decimal_count_cells", "invalid_numeric_cells")
        for item in (merged.get(key) or [])
    }
    extra_empty: list[dict[str, Any]] = []
    for item in merged.get("null_count_values") or []:
        ident = _count_cell_identity(item)
        if ident in covered:
            continue
        covered.add(ident)
        folded: dict[str, Any] = {
            "time": item.get("time") or item.get("interval") or "",
            "column": str(item.get("column") or "").strip().upper(),
            "value": item.get("value") or "",
        }
        if item.get("line") is not None:
            folded["line"] = item["line"]
        if item.get("detail"):
            folded["detail"] = item["detail"]
        extra_empty.append(folded)
    if extra_empty:
        merged["empty_cells"] = _merge_cell_issue_lists(
            list(merged.get("empty_cells") or []),
            extra_empty,
            key_fields=("time", "column"),
        )
    merged["null_count_values"] = []
    return merged


def _merge_source_issues(
    db_issues: dict[str, list[dict[str, str]]],
    source_issues: dict[str, list[dict[str, str]]] | None,
) -> dict[str, list]:
    """Build the DB Check payload from database findings plus source-CSV findings."""
    source = source_issues or {}
    merged: dict[str, list] = {
        "missing_intervals": [],
        "null_count_values": list(db_issues.get("null_count_values") or []),
        "db_missing_intervals": [],
    }
    for key, key_fields in _SOURCE_MERGE_KEYS.items():
        merged[key] = _merge_cell_issue_lists(
            list(db_issues.get(key) or []),
            list(source.get(key) or []),
            key_fields=key_fields,
        )
    return _fold_null_counts_into_empty_cells(merged)


def validate_job_trans_file(
    *,
    project_code: str,
    destination_prefix: str,
    object_name: str,
) -> dict[str, Any]:
    """Validate one uploaded manual-count file against tbl_job_trans and the source CSV."""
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

    source_issues = _source_file_issues(
        destination_prefix=destination_prefix, object_name=object_name
    )

    with engine.connect() as conn:
        trans_id = _find_trans_id(
            conn,
            project_code=project_code,
            filename=name,
            object_name=object_name,
            destination_prefix=destination_prefix,
        )

        if not trans_id:
            # A skipped file (duplicate TIME, parse error) has no rows to query, so the
            # source CSV is the only place its issues can still be reported.
            if not any((source_issues or {}).values()):
                return {
                    "object_name": object_name,
                    "file_name": name,
                    "ok": False,
                    "skipped": True,
                    "skip_reason": "No database plot found for this file yet.",
                    "issues": {},
                    "issue_counts": {},
                }
            issues = _merge_source_issues({}, source_issues)
            not_plotted_detail = _not_plotted_detail_from_source(source_issues)
            issues["not_plotted_to_db"] = [{"detail": not_plotted_detail}]
            issue_counts = _bt_db_check_issue_counts(issues)
            return {
                "object_name": object_name,
                "file_name": name,
                "ok": False,
                "skipped": False,
                "skip_reason": not_plotted_detail,
                "issues": issues,
                "issue_counts": issue_counts,
            }

        has_db_source = _db_plot_has_source_cells(conn, trans_id)
        plot_rows, plot_truncated = _db_plot_rows_for_validation(conn, trans_id)
        job_trans_count = _job_trans_row_count(conn, trans_id)

        if has_db_source and plot_rows:
            (
                empty_cells,
                decimal_count_cells,
                negative_count_cells,
                invalid_numeric_cells,
                _plot_missing_intervals,
            ) = _cell_issues_from_plot_rows(plot_rows)
            del _plot_missing_intervals
            out_of_order_time_rows = _out_of_order_time_rows_from_plot_rows(plot_rows)
            nonstandard_time_format = _nonstandard_time_format_from_plot_rows(plot_rows)
        else:
            empty_cells, decimal_count_cells, negative_count_cells, invalid_numeric_cells = (
                _db_payload_cell_issues(conn, trans_id)
            )
            out_of_order_time_rows = (
                _out_of_order_time_rows_from_plot_rows(plot_rows) if plot_rows else []
            )
            nonstandard_time_format = (
                _nonstandard_time_format_from_plot_rows(plot_rows) if plot_rows else []
            )

        # Only flag incomplete when neither the plot nor the source CSV could be read.
        cell_validation_available = job_trans_count > 0 or source_issues is not None

        # BT manual-count CSVs often have intentional time gaps; interval-gap checks are
        # not surfaced in DB Check yet (kept empty for parity with pre-DB-only behavior).
        issues = _merge_source_issues(
            {
                "empty_cells": empty_cells,
                "decimal_count_cells": decimal_count_cells,
                "negative_count_cells": negative_count_cells,
                "invalid_numeric_cells": invalid_numeric_cells,
                "unknown_columns": _db_unknown_movements(conn, trans_id),
                "out_of_order_time_rows": out_of_order_time_rows,
                "nonstandard_time_format": nonstandard_time_format,
                "null_count_values": _db_null_counts(conn, trans_id),
            },
            source_issues,
        )
        if plot_truncated:
            issues.setdefault("validation_incomplete", []).append(
                {
                    "detail": (
                        f"Database plot has more than {_MAX_PLOT_ROWS_FOR_VALIDATION:,} rows; "
                        "DB Check validated the first batch only."
                    )
                }
            )
        if not cell_validation_available:
            issues["validation_incomplete"] = [
                {
                    "detail": (
                        "Could not read source cell metadata from the database for this plot "
                        "(re-upload this file)."
                    )
                }
            ]

    issue_counts = _bt_db_check_issue_counts(issues)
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
