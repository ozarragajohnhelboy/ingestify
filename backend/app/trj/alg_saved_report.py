"""Finished ALG report of a whole project, for the Analytics view.

Each location keeps the run that was saved last, so a later upload replaces the
earlier one. The result has the same shape the upload page reads for a saved report.
"""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import text as sa_text

from app.db import get_engine
from app.trj.alg_class_save import CLASS_PAYLOAD_PREFIX, saved_class_intervals_from_rows
from app.trj.trj_atr_flow import ALG_PAYLOAD_PREFIX, _latest_run_by_loc


def _saved_alg_detail_rows(
    conn: Any,
    project_code: str,
    run_trans_id: str | None = None,
) -> list[tuple[Any, ...]]:
    """Every finished ALG count: loc index, run, saved at, interval, payload, movement, count."""
    return conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT BTRIM(l.loc_index), j.trans_id::text, j.created_at,
                   j.interval_start, j.payload, UPPER(BTRIM(o.movement)), o.count_value
            FROM tbl_deliv_job_trans j
            JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project_code)
              AND (j.payload LIKE :payload_prefix OR j.payload = 'alg_report:v1')
              AND (:run_trans_id IS NULL OR j.trans_id::text = :run_trans_id)
            ORDER BY j.interval_start, o.movement
            """
        ),
        {
            "project_code": project_code,
            "payload_prefix": ALG_PAYLOAD_PREFIX,
            "run_trans_id": run_trans_id,
        },
    ).fetchall()


def _saved_alg_class_detail_rows(
    conn: Any,
    project_code: str,
    run_trans_id: str | None = None,
) -> list[tuple[Any, ...]]:
    """Every finished ALG class count grouped later by location and saved run."""
    return conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT BTRIM(l.loc_index), j.trans_id::text, j.created_at,
                   j.interval_start, j.payload, UPPER(BTRIM(o.movement)), v.type_code, o.count_value
            FROM tbl_deliv_job_trans j
            JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
            LEFT JOIN dim_vehicle_type v ON v.vehicle_type_id = o.vehicle_type_id
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project_code)
              AND j.payload LIKE :payload_prefix
              AND (:run_trans_id IS NULL OR j.trans_id::text = :run_trans_id)
            ORDER BY j.interval_start, o.movement
            """
        ),
        {
            "project_code": project_code,
            "payload_prefix": f"{CLASS_PAYLOAD_PREFIX}%",
            "run_trans_id": run_trans_id,
        },
    ).fetchall()


def _payload_dict(raw: Any) -> dict[str, Any]:
    try:
        parsed = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _interval_key(moment: Any) -> str:
    return moment.isoformat() if hasattr(moment, "isoformat") else str(moment)


def _location_report(location_id: str, rows: list[tuple[Any, ...]]) -> dict[str, Any]:
    intervals: dict[str, dict[str, Any]] = {}
    movements: set[str] = set()
    for _loc, _run, _saved_at, interval_start, payload_raw, movement, count_value in rows:
        if interval_start is None or not movement:
            continue
        payload = _payload_dict(payload_raw)
        interval = intervals.setdefault(
            _interval_key(interval_start),
            {
                "interval_start": _interval_key(interval_start),
                "movement_counts": {},
                "original_algorithm_counts": payload.get("original_algorithm_counts") or {},
                "manual_counts": payload.get("manual_counts") or {},
                "applied_volume_edits": payload.get("applied_volume_edits") or [],
                "original_trj_movements": payload.get("original_trj_movements") or {},
                "review_decision": payload.get("review_decision"),
            },
        )
        interval["movement_counts"][movement] = int(count_value or 0)
        movements.add(movement)
    return {
        "location_id": location_id,
        "movements": sorted(movements),
        "intervals": list(intervals.values()),
    }


def _location_sort_key(location_id: str) -> tuple[int, int, str]:
    digits = "".join(ch for ch in location_id if ch.isdigit())
    return (0, int(digits), location_id) if digits else (1, 0, location_id)


def build_project_alg_report(
    rows: list[tuple[Any, ...]],
    class_rows: list[tuple[Any, ...]] | None = None,
) -> dict[str, Any]:
    """Group finished rows by location, keeping each location's latest saved run."""
    latest = _latest_run_by_loc(rows)
    class_rows_by_location_run: dict[tuple[str, str], list[tuple[Any, ...]]] = {}
    for row in class_rows or []:
        key = (str(row[0]), str(row[1]))
        class_rows_by_location_run.setdefault(key, []).append(row[3:])

    locations = []
    for loc_index in sorted(latest, key=_location_sort_key):
        trans_id = latest[loc_index][0]
        loc_rows = [row for row in rows if row[0] == loc_index and row[1] == trans_id]
        report = _location_report(loc_index, loc_rows)
        report["class_intervals"] = saved_class_intervals_from_rows(
            class_rows_by_location_run.get((str(loc_index), str(trans_id)), [])
        )
        if report["intervals"]:
            report["run_trans_id"] = trans_id
            locations.append(report)
    return {
        "ok": True,
        "found": bool(locations),
        "locations": locations,
        "run_trans_id": locations[0]["run_trans_id"] if locations else None,
    }


def fetch_project_saved_alg_report(
    project_code: str,
    run_trans_id: str | None = None,
) -> dict[str, Any]:
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Database is not configured.")
    with engine.connect() as conn:
        rows = _saved_alg_detail_rows(conn, project_code, run_trans_id)
        class_rows = _saved_alg_class_detail_rows(conn, project_code, run_trans_id) if rows else []
    return {"project_code": project_code, **build_project_alg_report(rows, class_rows)}
