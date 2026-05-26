"""Post-upload validation of manual-count CSV data in tbl_job_trans."""

from __future__ import annotations

import csv
import io
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.services.alg_parity import floor_to_15_min, parse_interval_start
from app.services.gcs_client import download_blob_bytes

_INTERVAL_STEP = timedelta(minutes=15)
_COUNT_CELL_RE = re.compile(r"^-?\d+$")
_MAX_ISSUES_PER_FILE = 40


def _norm_interval(dt: datetime) -> datetime:
    ts = floor_to_15_min(dt)
    if ts.tzinfo is not None:
        ts = ts.replace(tzinfo=None)
    return ts


def _fmt_interval(dt: datetime) -> str:
    return _norm_interval(dt).strftime("%m/%d/%Y %H:%M")


def _find_missing_intervals(times: list[datetime]) -> list[str]:
    if len(times) < 2:
        return []
    ordered = sorted({_norm_interval(t) for t in times})
    missing: list[str] = []
    for idx in range(len(ordered) - 1):
        cur = ordered[idx]
        nxt = ordered[idx + 1]
        expected = cur + _INTERVAL_STEP
        while expected < nxt:
            missing.append(_fmt_interval(expected))
            expected += _INTERVAL_STEP
    return missing


def _scan_csv_quality(
    file_bytes: bytes,
    *,
    object_name: str,
    filename: str,
) -> dict[str, list[dict[str, str]]]:
    """Scan raw CSV for interval gaps and bad movement cells."""
    missing_intervals: list[dict[str, str]] = []
    empty_cells: list[dict[str, str]] = []
    invalid_numeric_cells: list[dict[str, str]] = []

    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    parsed_times: list[datetime] = []

    for raw_row in reader:
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        row = {header: raw_row[idx] if idx < len(raw_row) else "" for idx, header in enumerate(headers or [])}
        time_raw = (row.get("TIME") or "").strip()
        interval_start = parse_interval_start(time_raw)
        if interval_start is None:
            continue
        parsed_times.append(interval_start)

        for movement in (headers or [])[1:]:
            movement = (movement or "").strip().upper()
            if not movement:
                continue
            raw_value = row.get(movement, "")
            cell = (raw_value or "").strip()
            if not cell:
                empty_cells.append(
                    {
                        "time": time_raw or _fmt_interval(interval_start),
                        "column": movement,
                        "value": "",
                    }
                )
                continue
            if not _COUNT_CELL_RE.fullmatch(cell):
                invalid_numeric_cells.append(
                    {
                        "time": time_raw or _fmt_interval(interval_start),
                        "column": movement,
                        "value": cell,
                    }
                )

    for gap in _find_missing_intervals(parsed_times):
        missing_intervals.append({"interval": gap})

    return {
        "missing_intervals": missing_intervals[:_MAX_ISSUES_PER_FILE],
        "empty_cells": empty_cells[:_MAX_ISSUES_PER_FILE],
        "invalid_numeric_cells": invalid_numeric_cells[:_MAX_ISSUES_PER_FILE],
    }


def _find_trans_id(conn: Any, *, project_code: str, filename: str) -> str | None:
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
              AND d.payload->>'status' = 'downloaded'
            ORDER BY d.created_at DESC
            LIMIT 1
            """
        ),
        {"code": project_code, "fn": filename},
    ).fetchone()
    return row[0] if row else None


def _db_null_counts(conn: Any, trans_id: str) -> list[dict[str, str]]:
    rows = conn.execute(
        text(
            """
            SELECT interval_start, movement
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
              AND count_value IS NULL
            ORDER BY interval_start, movement
            LIMIT :limit
            """
        ),
        {"tid": trans_id, "limit": _MAX_ISSUES_PER_FILE},
    ).fetchall()
    out: list[dict[str, str]] = []
    for interval_start, movement in rows:
        if not movement:
            continue
        ts = interval_start
        if isinstance(ts, datetime) and ts.tzinfo is not None:
            ts = ts.replace(tzinfo=None)
        out.append(
            {
                "interval": ts.strftime("%m/%d/%Y %H:%M") if isinstance(ts, datetime) else str(ts),
                "column": str(movement).strip().upper(),
            }
        )
    return out


def _db_missing_intervals(conn: Any, trans_id: str, expected_times: list[datetime]) -> list[dict[str, str]]:
    rows = conn.execute(
        text(
            """
            SELECT DISTINCT interval_start
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
            ORDER BY interval_start
            """
        ),
        {"tid": trans_id},
    ).fetchall()
    db_times: list[datetime] = []
    for (interval_start,) in rows:
        if isinstance(interval_start, datetime):
            db_times.append(_norm_interval(interval_start))
    expected = sorted({_norm_interval(t) for t in expected_times})
    if not expected:
        return []
    expected_set = set(expected)
    db_set = set(db_times)
    missing = sorted(expected_set - db_set)
    return [{"interval": _fmt_interval(t)} for t in missing[:_MAX_ISSUES_PER_FILE]]


def _download_csv_bytes(*, destination_prefix: str, object_name: str) -> bytes:
    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    if not bucket:
        raise RuntimeError("GCS bucket is not configured.")
    prefix = destination_prefix.strip().strip("/")
    rel = object_name.lstrip("/").replace("\\", "/")
    blob = f"{prefix}/{rel}" if prefix else rel
    return download_blob_bytes(bucket, blob)


def validate_job_trans_file(
    *,
    project_code: str,
    destination_prefix: str,
    object_name: str,
) -> dict[str, Any]:
    """Validate one plotted manual-count CSV against source bytes and tbl_job_trans."""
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

    try:
        file_bytes = _download_csv_bytes(destination_prefix=destination_prefix, object_name=object_name)
    except Exception as exc:
        return {
            "object_name": object_name,
            "file_name": name,
            "ok": False,
            "skipped": True,
            "skip_reason": f"Could not read uploaded CSV from storage: {exc}",
            "issues": {},
            "issue_counts": {},
        }

    try:
        csv_issues = _scan_csv_quality(file_bytes, object_name=object_name, filename=name)
    except UnicodeDecodeError:
        return {
            "object_name": object_name,
            "file_name": name,
            "ok": False,
            "skipped": False,
            "issues": {
                "invalid_numeric_cells": [
                    {"time": "", "column": "", "value": "File is not valid UTF-8 text."}
                ]
            },
            "issue_counts": {"invalid_numeric_cells": 1},
        }

    parsed_times: list[datetime] = []
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None
    for raw_row in reader:
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue
        row = {header: raw_row[idx] if idx < len(raw_row) else "" for idx, header in enumerate(headers or [])}
        interval_start = parse_interval_start(row.get("TIME", ""))
        if interval_start is not None:
            parsed_times.append(interval_start)

    with engine.connect() as conn:
        trans_id = _find_trans_id(conn, project_code=project_code, filename=name)
        if not trans_id:
            return {
                "object_name": object_name,
                "file_name": name,
                "ok": False,
                "skipped": True,
                "skip_reason": "No tbl_job_trans plot found for this file yet.",
                "issues": csv_issues,
                "issue_counts": {k: len(v) for k, v in csv_issues.items()},
            }

        db_issues = {
            "null_count_values": _db_null_counts(conn, trans_id),
            "db_missing_intervals": _db_missing_intervals(conn, trans_id, parsed_times),
        }

    issues = {
        "missing_intervals": csv_issues["missing_intervals"],
        "empty_cells": csv_issues["empty_cells"],
        "invalid_numeric_cells": csv_issues["invalid_numeric_cells"],
        **db_issues,
    }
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
    """Validate a batch of uploaded manual-count CSV files."""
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
