"""Convert upload records into SQLAlchemy ORM model instances."""
from __future__ import annotations

import json
import uuid
from typing import Any

from app.db import json_dumps_db
from app.models.db import JobTrans, TransObject
from app.models.upload.records import UploadJobTrans, UploadTransObject


def job_trans_from_upload(
    txn: UploadJobTrans,
    *,
    trans_id: uuid.UUID,
    loc_id: uuid.UUID | None = None,
    created_by: str | None = None,
) -> JobTrans:
    """Build a ``JobTrans`` ORM instance from a parsed upload transaction."""
    return JobTrans(
        id=uuid.uuid4(),
        trans_id=trans_id,
        loc_id=loc_id,
        created_by=created_by,
        zone_index=txn.zone_index,
        trajectory_index=txn.trajectory_index,
        sequence_index=txn.sequence_index,
        start_frame=txn.start_frame,
        end_frame=txn.end_frame,
        lane=txn.lane,
        track_points_count=txn.track_points_count,
        wheel_records_count=txn.wheel_records_count,
        interval_start=txn.interval_start,
        payload=_payload_text(txn.payload),
    )


def trans_objects_from_upload(
    txn: UploadJobTrans,
    *,
    job_txn_id: uuid.UUID,
) -> list[TransObject]:
    """Build ``TransObject`` ORM children for one upload transaction."""
    objects = txn.trans_objects or [
        UploadTransObject(
            entry_name=txn.entry_name,
            exit_name=txn.exit_name,
            movement=txn.movement,
            types=txn.types if isinstance(txn.types, str) else None,
            count_value=txn.count_value,
            speed=txn.speed,
        )
    ]
    result: list[TransObject] = []
    for obj in objects:
        result.append(
            TransObject(
                id=uuid.uuid4(),
                job_txn_id=job_txn_id,
                entry_name=obj.entry_name,
                exit_name=obj.exit_name,
                movement=obj.movement,
                types=obj.types_for_storage(),
                count_value=obj.count_value,
                speed=obj.speed,
                confidence_value=obj.confidence_value,
                vehicle_type_id=obj.vehicle_type_id,
            )
        )
    return result


def _payload_text(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        return json_dumps_db(value)
    return str(value)
