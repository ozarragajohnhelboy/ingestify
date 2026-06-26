"""Upload staging records — ingestify_v2 parity."""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional

from app.trj.ingestify.copy_models import TblJobTransCopy, TblTransObject


@dataclass
class UploadTransObjectRecord:
    entry_name: Optional[str] = None
    exit_name: Optional[str] = None
    movement: Optional[str] = None
    confidence_value: Optional[float] = None
    types: Optional[Any] = None
    vehicle_type_id: Optional[uuid.UUID] = None
    count_value: Optional[int] = None
    speed: Optional[float] = None

    def to_tbl_trans_object(self) -> TblTransObject:
        return TblTransObject(
            entry_name=self.entry_name,
            exit_name=self.exit_name,
            movement=self.movement,
            confidence_value=self.confidence_value,
            types=self.types,
            vehicle_type_id=self.vehicle_type_id,
            count_value=self.count_value,
            speed=self.speed,
        )


@dataclass
class UploadJobTransRecord:
    loc_id: Optional[uuid.UUID] = None
    zone_index: Optional[int] = None
    trajectory_index: Optional[int] = None
    sequence_index: Optional[int] = None
    start_frame: Optional[int] = None
    end_frame: Optional[int] = None
    lane: Optional[int] = None
    track_points_count: Optional[int] = None
    wheel_records_count: Optional[int] = None
    confidence_values: Optional[Any] = None
    interval_start: Optional[datetime] = None
    payload: Optional[Any] = None
    trans_objects: list[UploadTransObjectRecord] = field(default_factory=list)

    def to_tbl_job_trans(self, *, trans_id: uuid.UUID, created_by: str) -> TblJobTransCopy:
        return TblJobTransCopy.build(
            trans_id=trans_id,
            loc_id=self.loc_id,
            zone_index=self.zone_index,
            trajectory_index=self.trajectory_index,
            sequence_index=self.sequence_index,
            start_frame=self.start_frame,
            end_frame=self.end_frame,
            lane=self.lane,
            track_points_count=self.track_points_count,
            wheel_records_count=self.wheel_records_count,
            confidence_values=self.confidence_values,
            interval_start=self.interval_start,
            payload=self.payload,
            created_by=created_by,
            trans_objects=[child.to_tbl_trans_object() for child in self.trans_objects],
        )


def materialize_upload_batch(
    records: list[UploadJobTransRecord],
    *,
    trans_id: uuid.UUID,
    created_by: str,
) -> tuple[list[TblJobTransCopy], list[TblTransObject]]:
    parents: list[TblJobTransCopy] = []
    children: list[TblTransObject] = []
    for record in records:
        parent = record.to_tbl_job_trans(trans_id=trans_id, created_by=created_by)
        parents.append(parent)
        children.extend(parent.trans_objects)
    return parents, children
