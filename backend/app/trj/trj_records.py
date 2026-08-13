"""TRJ-specific adapters between row dicts and the shared upload records."""
from __future__ import annotations

import json
from typing import Any

from app.db import json_dumps_db
from app.models.upload.records import UploadJobTrans, UploadTransObject


def trj_row_to_upload(row: dict[str, Any]) -> UploadJobTrans:
    """Build an ``UploadJobTrans`` from a TRJ parser row dict."""
    trans = UploadJobTrans(
        zone_name=row.get("zone_name"),
        zone_index=row.get("zone_index"),
        trajectory_index=row.get("trajectory_index"),
        sequence_index=row.get("sequence_index"),
        start_frame=row.get("start_frame"),
        end_frame=row.get("end_frame"),
        lane=row.get("lane"),
        track_points_count=row.get("track_points_count"),
        wheel_records_count=row.get("wheel_records_count"),
        confidence_values=row.get("confidence_values"),
        payload=row.get("payload"),
        interval_start=row.get("interval_start"),
        entry_name=row.get("entry_name"),
        exit_name=row.get("exit_name"),
        movement=row.get("movement"),
        types=row.get("types"),
        speed=row.get("speed"),
        count_value=row.get("count_value", 1),
    )
    trans.trans_objects = [
        UploadTransObject(
            entry_name=trans.entry_name,
            exit_name=trans.exit_name,
            movement=trans.movement,
            types=trans.types,
            speed=trans.speed,
            count_value=trans.count_value if trans.count_value is not None else 1,
        )
    ]
    return trans


def upload_to_trj_row(txn: UploadJobTrans) -> dict[str, Any]:
    """Serialize an ``UploadJobTrans`` back to a TRJ persistence row dict."""
    primary = txn.trans_objects[0] if txn.trans_objects else None
    return {
        "zone_name": txn.zone_name,
        "zone_index": txn.zone_index,
        "trajectory_index": txn.trajectory_index,
        "sequence_index": txn.sequence_index,
        "start_frame": txn.start_frame,
        "end_frame": txn.end_frame,
        "entry_name": (primary.entry_name if primary else txn.entry_name),
        "exit_name": (primary.exit_name if primary else txn.exit_name),
        "types": (primary.types_for_storage() if primary else _types_storage(txn.types)),
        "speed": (primary.speed if primary else txn.speed),
        "lane": txn.lane,
        "track_points_count": txn.track_points_count,
        "wheel_records_count": txn.wheel_records_count,
        "confidence_values": txn.confidence_values,
        "payload": txn.payload,
        "interval_start": txn.interval_start,
        "movement": (primary.movement if primary else txn.movement),
        "count_value": (
            primary.count_value if primary and primary.count_value is not None else txn.count_value
        ),
    }


def _types_storage(types: str | list[str] | None) -> str | None:
    if types is None:
        return None
    if isinstance(types, list):
        return json_dumps_db(types)
    return str(types)
