"""Class counts of finished ALG reports, added to the ATR files All Flow reads.

A finished class report keeps the final count of every FHWA class per movement and
15-minute interval. The ATR file already has the finished volume. This adds the same
numbers split by class, on the same intervals, so All Flow can add chosen classes together.
"""

from __future__ import annotations

import json
from typing import Any, Callable

from sqlalchemy import text as sa_text

from app.trj.alg_class_counts import FHWA_CLASS_KEYS
from app.trj.alg_class_save import CLASS_PAYLOAD_PREFIX


def saved_class_rows(conn: Any, project_code: str) -> list[tuple[Any, ...]]:
    """Every finished class count of the project: loc index, run, interval, movement, class, count."""
    return conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT BTRIM(l.loc_index), j.trans_id::text, j.interval_start,
                   UPPER(BTRIM(o.movement)), v.type_code, o.count_value
            FROM tbl_deliv_job_trans j
            JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            LEFT JOIN dim_vehicle_type v ON v.vehicle_type_id = o.vehicle_type_id
            WHERE LOWER(p.project_code) = LOWER(:project_code)
              AND j.payload LIKE :prefix
            ORDER BY j.interval_start
            """
        ),
        {"project_code": project_code, "prefix": f"{CLASS_PAYLOAD_PREFIX}%"},
    ).fetchall()


def saved_manual_rows(conn: Any, project_code: str) -> list[tuple[Any, ...]]:
    """The saved payload of every finished class row: loc index, run, interval, payload."""
    return conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT BTRIM(l.loc_index), j.trans_id::text, j.interval_start, j.payload
            FROM tbl_deliv_job_trans j
            JOIN dim_loc l ON l.loc_id = j.loc_id
            JOIN dim_proj p ON p.proj_id = l.proj_id
            WHERE LOWER(p.project_code) = LOWER(:project_code)
              AND j.payload LIKE :prefix
            ORDER BY j.interval_start
            """
        ),
        {"project_code": project_code, "prefix": f"{CLASS_PAYLOAD_PREFIX}%"},
    ).fetchall()


def _class_number(class_key: str) -> int:
    return int(class_key.removeprefix("FHWA"))


def class_series_for_file(
    rows: list[tuple[Any, ...]],
    *,
    loc_index: str,
    trans_id: str,
    intervals: list[str],
    movements: list[str],
    label_for: Callable[[Any], str | None],
) -> tuple[list[str], dict[str, dict[str, dict[str, list[int]]]]]:
    """(class keys, {movement: {class: {"values": [...]}}}) aligned to the file's interval labels."""
    index_by_label = {label: index for index, label in enumerate(intervals)}
    series: dict[str, dict[str, dict[str, list[int]]]] = {}
    keys: set[str] = set()
    for row_loc, row_run, interval_start, movement, type_code, count_value in rows:
        class_key = str(type_code or "").strip().upper()
        if row_loc != loc_index or row_run != trans_id or movement not in movements:
            continue
        if class_key not in FHWA_CLASS_KEYS:
            continue
        index = index_by_label.get(label_for(interval_start) or "")
        if index is None:
            continue
        by_class = series.setdefault(movement, {})
        values = by_class.setdefault(class_key, {"values": [0] * len(intervals)})["values"]
        values[index] += int(count_value or 0)
        keys.add(class_key)
    return sorted(keys, key=_class_number), series


def _payload_manual(raw: Any) -> tuple[str, dict[str, Any]]:
    """(movement, manual class counts) of one saved class row. Bad payloads read as empty."""
    try:
        payload = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return "", {}
    if not isinstance(payload, dict):
        return "", {}
    manual = payload.get("manual_class_counts")
    return str(payload.get("movement") or "").strip().upper(), manual if isinstance(manual, dict) else {}


def manual_series_for_file(
    rows: list[tuple[Any, ...]],
    *,
    loc_index: str,
    trans_id: str,
    intervals: list[str],
    movements: list[str],
    label_for: Callable[[Any], str | None],
) -> dict[str, dict[str, dict[str, list[int | None]]]]:
    """{movement: {class: {"values": [...]}}} of the manual counts, None where nothing was counted.

    Only the intervals the analyst typed a manual count for carry numbers, like the ALG report.
    """
    index_by_label = {label: index for index, label in enumerate(intervals)}
    series: dict[str, dict[str, dict[str, list[int | None]]]] = {}
    for row_loc, row_run, interval_start, payload_raw in rows:
        if row_loc != loc_index or row_run != trans_id:
            continue
        movement, manual = _payload_manual(payload_raw)
        index = index_by_label.get(label_for(interval_start) or "")
        if index is None or movement not in movements:
            continue
        for raw_key, raw_value in manual.items():
            class_key = str(raw_key or "").strip().upper()
            if class_key not in FHWA_CLASS_KEYS or raw_value is None:
                continue
            by_class = series.setdefault(movement, {})
            by_class.setdefault(class_key, {"values": [None] * len(intervals)})["values"][index] = int(raw_value)
    return series


def attach_class_series(
    atr_file: dict[str, Any],
    rows: list[tuple[Any, ...]],
    *,
    loc_index: str,
    trans_id: str,
    label_for: Callable[[Any], str | None],
    manual_rows: list[tuple[Any, ...]] | None = None,
) -> None:
    """Add class_keys and class_series to an ATR file when its report saved class counts.

    With manual_rows the saved manual class counts are added as manual_class_series. The
    algorithm class_series is never changed by them.
    """
    keys, series = class_series_for_file(
        rows,
        loc_index=loc_index,
        trans_id=trans_id,
        intervals=atr_file.get("intervals") or [],
        movements=atr_file.get("movements") or [],
        label_for=label_for,
    )
    if keys:
        atr_file["class_keys"] = keys
        atr_file["class_series"] = series
        manual = manual_series_for_file(
            manual_rows or [],
            loc_index=loc_index,
            trans_id=trans_id,
            intervals=atr_file.get("intervals") or [],
            movements=atr_file.get("movements") or [],
            label_for=label_for,
        )
        if manual:
            atr_file["manual_class_series"] = manual
