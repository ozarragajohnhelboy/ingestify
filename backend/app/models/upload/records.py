"""Upload-side dataclasses — typed handoff between parse and persist layers."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from app.db import json_dumps_db


UploadKind = Literal["trj", "mc", "bt"]


@dataclass
class UploadTransObject:
    """Count/movement facts that land in ``tbl_trans_object``."""

    entry_name: str | None = None
    exit_name: str | None = None
    movement: str | None = None
    types: str | list[str] | None = None
    count_value: int | None = None
    speed: float | None = None
    confidence_value: float | None = None
    vehicle_type_id: Any = None

    def types_for_storage(self) -> str | None:
        if self.types is None:
            return None
        if isinstance(self.types, list):
            return json_dumps_db(self.types)
        return str(self.types)


@dataclass
class UploadJobTrans:
    """One parent ``tbl_job_trans`` row plus optional child trans_objects (ingestify-style)."""

    interval_start: datetime | None = None
    sequence_index: int | None = None
    zone_index: int | None = None
    trajectory_index: int | None = None
    start_frame: int | None = None
    end_frame: int | None = None
    lane: int | None = None
    track_points_count: int | None = None
    wheel_records_count: int | None = None
    confidence_values: Any = None
    payload: Any = None
    zone_name: str | None = None
    trans_objects: list[UploadTransObject] = field(default_factory=list)
    entry_name: str | None = None
    exit_name: str | None = None
    movement: str | None = None
    types: str | list[str] | None = None
    speed: float | None = None
    count_value: int | None = None


@dataclass
class UploadSourceFile:
    """Parsed upload artifact ready for persistence."""

    kind: UploadKind
    object_name: str | None
    transactions: list[UploadJobTrans] = field(default_factory=list)
