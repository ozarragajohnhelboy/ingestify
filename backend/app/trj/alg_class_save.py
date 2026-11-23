"""Class tab of the ALG report: the reviewed FHWA class counts saved with the finished volume.

Each class row is one deliverable interval at the location, one movement, with the final
count of every FHWA class (the manual count when it was accepted, the TRJ count otherwise).
Accepting a class row also sets that movement's volume, so the saved volume must agree.
"""

from __future__ import annotations

import json
import math
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text as sa_text

from app.trj.alg_class_counts import FHWA_CLASS_KEYS

CLASS_PAYLOAD_PREFIX = '{"source":"alg_class_report",'
_DECISIONS = {None, "accepted", "rejected"}


def _whole_count(raw: Any, label: str, *, allow_blank: bool = False) -> int | None:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if allow_blank:
            return None
        raise ValueError(f"{label} must be a whole number.")
    if isinstance(raw, bool):
        raise ValueError(f"{label} must be a whole number.")
    try:
        value = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a whole number.") from exc
    if value < 0 or str(raw).strip() not in {str(value), f"{value}.0"}:
        raise ValueError(f"{label} must be a non-negative whole number.")
    return value


def _class_counts(raw: Any, label: str, *, allow_blank: bool = False) -> dict[str, int | None]:
    counts: dict[str, int | None] = {}
    for raw_key, raw_value in (raw or {}).items():
        class_key = str(raw_key or "").strip().upper()
        if class_key not in FHWA_CLASS_KEYS:
            raise ValueError(f"{label}: {raw_key} is not a vehicle class from FHWA1 to FHWA13.")
        counts[class_key] = _whole_count(raw_value, f"{label} {class_key} count", allow_blank=allow_blank)
    return counts


def _interval_start(raw: Any) -> datetime:
    if isinstance(raw, datetime):
        return raw
    try:
        return datetime.fromisoformat(str(raw))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid ALG class report interval: {raw}") from exc


def _expected_final(original: dict[str, int], manual: dict[str, int | None], decision: str | None) -> dict[str, int]:
    return {
        key: (manual[key] if decision == "accepted" and manual.get(key) is not None else count)
        for key, count in original.items()
    }


ADJUST_FORMULA = "adjust"


def _class_edit_amount(count: int, percentage: float) -> int:
    """Percentage of a class count rounded to the nearest whole count, halves rounding away from zero.

    Uses floor(|x| + 0.5) with the sign of x rather than round() (which rounds halves to even)
    so the saved counts match the ALG report's frontend preview exactly.
    """
    exact = count * percentage / 100
    return int(math.copysign(math.floor(abs(exact) + 0.5), exact))


def _apply_adjust_edit(updated: dict[str, int], edit: dict[str, Any], percentage: float, movement: str) -> None:
    """Raise or lower one class by any signed percentage. No other class changes and it never goes below 0."""
    basis_class = str(edit.get("basis_class") or "").strip().upper()
    if (
        basis_class not in FHWA_CLASS_KEYS
        or str(edit.get("target_class") or "").strip()
        or not math.isfinite(percentage)
    ):
        raise ValueError(f"{movement} class adjust edit is invalid.")
    if basis_class not in updated:
        raise ValueError(f"{movement} class adjust edit must use an FHWA class in the original counts.")
    updated[basis_class] += max(_class_edit_amount(updated[basis_class], percentage), -updated[basis_class])


def _apply_class_edits(
    original: dict[str, int],
    edits: list[dict[str, Any]],
    movement: str,
) -> dict[str, int]:
    updated = dict(original)
    for edit in edits:
        basis_class = str(edit.get("basis_class") or "").strip().upper()
        target_class = str(edit.get("target_class") or "").strip().upper()
        formula = edit.get("formula")
        try:
            percentage = float(edit.get("percentage"))
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{movement} class edit percentage is not a number.") from exc
        if formula == ADJUST_FORMULA:
            _apply_adjust_edit(updated, edit, percentage, movement)
            continue
        if (
            basis_class not in FHWA_CLASS_KEYS
            or target_class not in FHWA_CLASS_KEYS
            or basis_class == target_class
            or formula not in {"+", "-"}
            or not math.isfinite(percentage)
            or percentage < 0
            or percentage > 100
        ):
            raise ValueError(f"{movement} class edit is invalid.")
        if basis_class not in updated or target_class not in updated:
            raise ValueError(f"{movement} class edit must include both FHWA classes in the original counts.")
        amount = _class_edit_amount(updated[basis_class], percentage)
        amount = min(amount, updated[basis_class] if formula == "+" else updated[target_class])
        if formula == "+":
            updated[basis_class] -= amount
            updated[target_class] += amount
        else:
            updated[basis_class] += amount
            updated[target_class] -= amount
    return updated


def _normalize_class_interval(item: dict[str, Any]) -> dict[str, Any]:
    movement = str(item.get("movement") or "").strip().upper()
    if not movement:
        raise ValueError("ALG class report movement names cannot be blank.")
    original_trj_movement = str(item.get("original_trj_movement") or movement).strip().upper()
    if not original_trj_movement:
        raise ValueError("Original TRJ movement name cannot be blank.")
    decision = item.get("review_decision")
    if decision not in _DECISIONS:
        raise ValueError("ALG class review decision must be accepted or rejected.")
    original = _class_counts(item.get("original_class_counts"), f"{movement} TRJ class")
    manual = _class_counts(item.get("manual_class_counts"), f"{movement} manual class", allow_blank=True)
    final = _class_counts(item.get("class_counts"), f"{movement} saved class")
    applied_edits = item.get("applied_class_edits") or []
    if not original or set(final) != set(original):
        raise ValueError("Each ALG class interval must save every class it has a TRJ count for.")
    if any(value is not None for value in manual.values()) and decision is None:
        raise ValueError("Class rows with manual counts must be accepted or rejected before saving.")
    edited = _apply_class_edits(original, applied_edits, movement)
    supplied_edited = item.get("algorithm_class_counts")
    if supplied_edited is not None and _class_counts(
        supplied_edited,
        f"{movement} edited algorithm class",
    ) != edited:
        raise ValueError(f"Saved {movement} edited Algorithm Counts do not match the applied edits.")
    expected = _expected_final(edited, manual, decision)
    if final != expected:
        raise ValueError(f"Saved {movement} class counts do not match their review decision.")
    return {
        "interval_start": _interval_start(item.get("interval_start")),
        "movement": movement,
        "original_trj_movement": original_trj_movement,
        "movement_changed": original_trj_movement != movement,
        "original_class_counts": original,
        "algorithm_class_counts": edited,
        "manual_class_counts": manual,
        "applied_class_edits": applied_edits,
        "class_counts": final,
        "review_decision": decision,
    }


def normalize_class_intervals(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Validate the class rows of one location. Raises ValueError on the first bad row."""
    seen: set[tuple[datetime, str]] = set()
    normalized = []
    for item in items:
        row = _normalize_class_interval(item)
        key = (row["interval_start"], row["movement"])
        if key in seen:
            raise ValueError(f"Duplicate ALG class report row: {row['movement']} {row['interval_start'].isoformat()}")
        seen.add(key)
        normalized.append(row)
    return normalized


def _alg_slot(value: datetime) -> datetime:
    """Naive 15-minute clock used to join a class row with its volume. ALG times are wall-clock, not instants."""
    if value.tzinfo is not None:
        value = value.replace(tzinfo=None)
    rounded = int(round((value.hour * 60 + value.minute) / 15) * 15)
    extra_days, rounded = divmod(rounded, 24 * 60)
    return datetime(value.year, value.month, value.day, rounded // 60, rounded % 60) + timedelta(days=extra_days)


def _class_total(counts: dict[str, int | None]) -> int:
    return sum(int(count or 0) for count in counts.values())


def check_class_volume(volume_intervals: list[dict[str, Any]], class_intervals: list[dict[str, Any]]) -> None:
    """An accepted class row sets its movement's volume to the sum of its classes.

    Other rows keep the TRJ volume, shifted by whatever their class edits added or removed
    (Adjust edits change a class total; Move edits do not), so the classes and volume agree.
    """
    volume_by_time = {_alg_slot(item["interval_start"]): item for item in volume_intervals}
    for row in class_intervals:
        volume = volume_by_time.get(_alg_slot(row["interval_start"]))
        if volume is None or row["movement"] not in volume["movement_counts"]:
            continue
        saved = int(volume["movement_counts"][row["movement"]])
        if row["review_decision"] == "accepted":
            expected = _class_total(row["class_counts"])
        else:
            original = volume["original_algorithm_counts"].get(row["movement"])
            if original is None:
                continue
            edit_change = _class_total(row["algorithm_class_counts"]) - _class_total(row["original_class_counts"])
            expected = max(0, int(original) + edit_change)
        if saved != expected:
            raise ValueError(f"Saved {row['movement']} volume does not match its class review.")


def _vehicle_type_ids(conn: Any, class_keys: set[str]) -> dict[str, uuid.UUID]:
    rows = conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            "SELECT type_code, vehicle_type_id FROM dim_vehicle_type WHERE type_code = ANY(CAST(:codes AS text[]))"
        ),
        {"codes": sorted(class_keys)},
    ).fetchall()
    found = {str(code).upper(): value for code, value in rows}
    missing = sorted(class_keys - set(found))
    if missing:
        raise ValueError(f"Vehicle types are not set up for: {', '.join(missing)}.")
    return found


def class_rows_for_save(
    conn: Any,
    class_intervals: list[dict[str, Any]],
    *,
    trans_id: str,
    loc_id: str,
    created_by: str | None,
    entry_exit_for: Any,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Deliverable rows for the class intervals: (tbl_deliv_job_trans rows, tbl_deliv_object rows)."""
    class_keys = {key for row in class_intervals for key in row["class_counts"]}
    type_ids = _vehicle_type_ids(conn, class_keys) if class_keys else {}
    parent_rows: list[dict[str, Any]] = []
    object_rows: list[dict[str, Any]] = []
    for row in class_intervals:
        job_txn_id = uuid.uuid4()
        payload = json.dumps(
            {
                "source": "alg_class_report",
                "version": 1,
                "movement": row["movement"],
                "movement_changed": row["movement_changed"],
                "original_trj_movement": row["original_trj_movement"],
                "original_class_counts": row["original_class_counts"],
                "algorithm_class_counts": row["algorithm_class_counts"],
                "manual_class_counts": row["manual_class_counts"],
                "applied_class_edits": row["applied_class_edits"],
                "review_decision": row["review_decision"],
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        parent_rows.append(
            {
                "job_txn_id": job_txn_id,
                "trans_id": uuid.UUID(trans_id),
                "loc_id": uuid.UUID(loc_id),
                "interval_start": row["interval_start"],
                "payload": payload,
                "created_by": created_by,
            }
        )
        entry_name, exit_name = entry_exit_for(row["movement"])
        for class_key, count_value in row["class_counts"].items():
            object_rows.append(
                {
                    "trans_obj_id": uuid.uuid4(),
                    "job_txn_id": job_txn_id,
                    "entry_name": entry_name,
                    "exit_name": exit_name,
                    "movement": row["movement"],
                    "vehicle_type_id": type_ids[class_key],
                    "count_value": count_value,
                }
            )
    return parent_rows, object_rows


def _payload_dict(raw: Any) -> dict[str, Any]:
    try:
        parsed = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def fetch_saved_class_intervals(conn: Any, *, trans_id: str, loc_id: str) -> list[dict[str, Any]]:
    """The finished class rows of one location and run, with the final count of each class."""
    rows = conn.execute(
        sa_text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; values use bound params.
            """
            SELECT j.interval_start, j.payload, UPPER(BTRIM(o.movement)), v.type_code, o.count_value
            FROM tbl_deliv_job_trans j
            JOIN tbl_deliv_object o ON o.job_txn_id = j.job_txn_id
            LEFT JOIN dim_vehicle_type v ON v.vehicle_type_id = o.vehicle_type_id
            WHERE j.trans_id = CAST(:trans_id AS uuid)
              AND j.loc_id = CAST(:loc_id AS uuid)
              AND j.payload LIKE :prefix
            ORDER BY j.interval_start, UPPER(BTRIM(o.movement))
            """
        ),
        {"trans_id": trans_id, "loc_id": loc_id, "prefix": f"{CLASS_PAYLOAD_PREFIX}%"},
    ).fetchall()
    return saved_class_intervals_from_rows(rows)


def saved_class_intervals_from_rows(rows: list[tuple[Any, ...]]) -> list[dict[str, Any]]:
    by_key: dict[tuple[str, str], dict[str, Any]] = {}
    for interval_start, payload_raw, movement, type_code, count_value in rows:
        class_key = str(type_code or "").strip().upper()
        if interval_start is None or not movement or class_key not in FHWA_CLASS_KEYS:
            continue
        start = interval_start.isoformat() if hasattr(interval_start, "isoformat") else str(interval_start)
        payload = _payload_dict(payload_raw)
        item = by_key.setdefault(
            (start, movement),
            {
                "interval_start": start,
                "movement": movement,
                "movement_changed": bool(payload.get("movement_changed", False)),
                "original_trj_movement": payload.get("original_trj_movement") or movement,
                "class_counts": {},
                "algorithm_class_counts": payload.get("algorithm_class_counts")
                or payload.get("original_class_counts")
                or {},
                "original_class_counts": payload.get("original_class_counts") or {},
                "manual_class_counts": payload.get("manual_class_counts") or {},
                "applied_class_edits": payload.get("applied_class_edits") or [],
                "review_decision": payload.get("review_decision"),
            },
        )
        item["class_counts"][class_key] = int(count_value or 0)
    return list(by_key.values())
