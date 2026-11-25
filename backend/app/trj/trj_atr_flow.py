"""ATR/ADT through-volumes from finished ALG reports, shaped like an All Flow file.

A finished ALG report saves one Location ID (001, 002, ...) per location in the
deliverable tables. That Location ID is the ATR station a001, a002. Each saved interval
already holds the final count: the manual count when it was accepted, the algorithm
count otherwise. This module sums them into 15-minute buckets so All Flow can read an
ATR the same way it reads a TMC CSV.
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from sqlalchemy import text as sa_text

from app.db import get_engine
from app.trj.alg_class_atr import attach_class_series, saved_class_rows, saved_manual_rows

ATR_BUCKET_MINUTES = 15
ALG_PAYLOAD_PREFIX = '{"source":"alg_report",%'
# An ATR has one through road. Turn movements are not part of its volume.
ATR_THROUGH_MOVEMENTS = ("NT", "ST", "ET", "WT")


def _interval_label(moment: datetime) -> str:
    """Same label shape as BT CSV intervals: M/D/YYYY H:mm."""
    return f"{moment.month}/{moment.day}/{moment.year} {moment.hour}:{moment.minute:02d}"


def _bucket_start(value: Any) -> datetime | None:
    moment = value
    if isinstance(value, str):
        try:
            moment = datetime.fromisoformat(value)
        except ValueError:
            return None
    if not isinstance(moment, datetime):
        return None
    floored = moment.minute - moment.minute % ATR_BUCKET_MINUTES
    return moment.replace(minute=floored, second=0, microsecond=0, tzinfo=None)


def _bucket_label(value: Any) -> str | None:
    bucket = _bucket_start(value)
    return _interval_label(bucket) if bucket else None


def _through_totals_by_bucket(rows: list[dict[str, Any]]) -> dict[datetime, dict[str, int]]:
    totals: dict[datetime, dict[str, int]] = {}
    for row in rows:
        movement = str(row.get("movement") or "").strip().upper()
        if movement not in ATR_THROUGH_MOVEMENTS:
            continue
        bucket = _bucket_start(row.get("interval_start"))
        if bucket is None:
            continue
        per_movement = totals.setdefault(bucket, {})
        per_movement[movement] = per_movement.get(movement, 0) + int(row.get("count_value") or 0)
    return totals


def atr_flow_file(
    *,
    project_code: str,
    loc_index: str,
    rows: list[dict[str, Any]],
    run_trans_id: str = "",
    created_at: Any = None,
    stored_location_id: str = "",
) -> dict[str, Any] | None:
    """One All Flow style file for an ATR, or None when the report has no through movement."""
    totals = _through_totals_by_bucket(rows)
    if not totals:
        return None
    buckets = sorted(totals)
    present = {movement for per_movement in totals.values() for movement in per_movement}
    movements = [movement for movement in ATR_THROUGH_MOVEMENTS if movement in present]
    series = {
        movement: {"values": [totals[bucket].get(movement, 0) for bucket in buckets]}
        for movement in movements
    }
    file_name = f"{project_code} Volume-{loc_index}"
    return {
        "object_name": f"{project_code}/{loc_index}/trj-volume",
        "file_name": file_name,
        "trans_id": run_trans_id,
        "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
        "loc_index": loc_index,
        "location_id": str(stored_location_id or "").strip(),
        "source": "alg_report",
        "movements": movements,
        "intervals": [_interval_label(bucket) for bucket in buckets],
        "series": series,
    }


def atr_code_for_zone(location_id: str) -> str:
    """Location ID 001, 1, or a001 is ATR station a001. Empty when it is not a location number."""
    token = str(location_id or "").strip()
    prefixed = re.fullmatch(r"a(\d+)", token, flags=re.IGNORECASE)
    digits = prefixed.group(1) if prefixed else token
    if not digits.isdigit():
        return ""
    trimmed = digits.lstrip("0") or "0"
    return f"a{trimmed.zfill(3)}"


def atr_zones_to_codes(stored_ids: list[str]) -> list[tuple[str, str]]:
    """One stored location per ATR code. a001 wins over 001 when both have saved counts."""
    chosen: dict[str, str] = {}
    for stored in stored_ids:
        code = atr_code_for_zone(stored)
        if not code:
            continue
        current = chosen.get(code)
        if current is None or str(stored).strip().lower().startswith("a"):
            chosen[code] = str(stored).strip()
    return sorted((code, stored) for code, stored in chosen.items())


def _saved_alg_rows(conn: Any, project_code: str) -> list[tuple[Any, ...]]:
    """Every finished ALG count of the project: loc index, run, saved at, interval, movement, count."""
    return conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT BTRIM(l.loc_index), j.trans_id::text, j.created_at,
                   j.interval_start, UPPER(BTRIM(o.movement)), o.count_value
            FROM tbl_deliv_job_trans j
            JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project_code)
              AND (j.payload LIKE :payload_prefix OR j.payload = 'alg_report:v1')
            ORDER BY j.interval_start
            """
        ),
        {"project_code": project_code, "payload_prefix": ALG_PAYLOAD_PREFIX},
    ).fetchall()


def _latest_run_by_loc(rows: list[tuple[Any, ...]]) -> dict[str, tuple[str, Any]]:
    """For each stored loc index, the run saved last: (trans_id, created_at)."""
    latest: dict[str, tuple[str, Any]] = {}
    for loc_index, trans_id, created_at, *_rest in rows:
        if not loc_index:
            continue
        current = latest.get(loc_index)
        if current is None or (created_at is not None and (current[1] is None or created_at > current[1])):
            latest[loc_index] = (trans_id, created_at)
    return latest


def _analytics_rows_for_run(
    rows: list[tuple[Any, ...]], loc_index: str, trans_id: str
) -> list[dict[str, Any]]:
    return [
        {"interval_start": interval_start, "movement": movement, "count_value": count_value}
        for row_loc, row_run, _saved_at, interval_start, movement, count_value in rows
        if row_loc == loc_index and row_run == trans_id
    ]


def fetch_project_atr_files(project_code: str) -> list[dict[str, Any]]:
    """Latest finished ALG volume for every location, labeled as the ATR station (001 → a001)."""
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")
    with engine.connect() as conn:
        rows = _saved_alg_rows(conn, project_code)
        class_rows = saved_class_rows(conn, project_code)
        manual_rows = saved_manual_rows(conn, project_code)
    latest = _latest_run_by_loc(rows)
    files: list[dict[str, Any]] = []
    for atr_code, stored_id in atr_zones_to_codes(list(latest)):
        trans_id, created_at = latest[stored_id]
        built = atr_flow_file(
            project_code=project_code,
            loc_index=atr_code,
            rows=_analytics_rows_for_run(rows, stored_id, trans_id),
            run_trans_id=trans_id,
            created_at=created_at,
            stored_location_id=stored_id,
        )
        if built:
            attach_class_series(
                built,
                class_rows,
                loc_index=stored_id,
                trans_id=trans_id,
                label_for=_bucket_label,
                manual_rows=manual_rows,
            )
            files.append(built)
    return files
