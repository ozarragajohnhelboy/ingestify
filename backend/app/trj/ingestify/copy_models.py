"""Dataclass DB row models for asyncpg COPY (ingestify_v2 parity)."""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, ClassVar, Mapping, Optional, TYPE_CHECKING

from app.db import json_dumps_db
from app.trj.ingestify.uuid_utils import new_uuid

if TYPE_CHECKING:
    from app.trj.ingestify.copy_models import TblTransObject


@dataclass
class DimJobTransCopy:
    trans_id: uuid.UUID
    trans_type: str
    source: str
    parent_trans_id: Optional[uuid.UUID] = None
    proj_id: Optional[uuid.UUID] = None
    capture_date: Optional[datetime] = None
    file_name: Optional[str] = None
    parsing_method: Optional[str] = None
    parse_date: Optional[datetime] = None
    payload: Optional[dict[str, Any]] = None
    created_by: Optional[str] = None
    created_at: Optional[datetime] = None
    modified_by: Optional[str] = None
    modified_at: Optional[datetime] = None

    DB_COLUMNS: ClassVar[tuple[str, ...]] = (
        "trans_id",
        "parent_trans_id",
        "trans_type",
        "proj_id",
        "source",
        "capture_date",
        "file_name",
        "parsing_method",
        "parse_date",
        "payload",
        "created_by",
        "created_at",
        "modified_by",
        "modified_at",
    )
    TABLE: str = field(default="dim_job_trans", init=False, repr=False)
    SCHEMA: str = field(default="public", init=False, repr=False)


@dataclass
class TblTransObject:
    job_txn_id: Optional[uuid.UUID] = None
    trans_obj_id: Optional[uuid.UUID] = None
    trans_object_id: Optional[uuid.UUID] = None
    id: Optional[uuid.UUID] = None
    trans_id: Optional[uuid.UUID] = None
    entry_name: Optional[str] = None
    exit_name: Optional[str] = None
    movement: Optional[str] = None
    confidence_value: Optional[float] = None
    types: Optional[Any] = None
    vehicle_type_id: Optional[uuid.UUID] = None
    count_value: Optional[int] = None
    speed: Optional[float] = None

    DB_COLUMNS: ClassVar[tuple[str, ...]] = (
        "trans_obj_id",
        "job_txn_id",
        "entry_name",
        "exit_name",
        "movement",
        "confidence_value",
        "types",
        "vehicle_type_id",
        "count_value",
        "speed",
    )
    TABLE: str = field(default="tbl_trans_object", init=False, repr=False)
    SCHEMA: str = field(default="public", init=False, repr=False)

    def __post_init__(self) -> None:
        if self.job_txn_id is None and self.trans_id is not None:
            self.job_txn_id = self.trans_id
        self.trans_id = self.job_txn_id
        if self.trans_obj_id is None:
            self.trans_obj_id = self.trans_object_id or self.id or new_uuid()
        self.trans_object_id = self.trans_obj_id
        self.id = self.trans_obj_id
        if isinstance(self.types, (list, tuple, set)):
            self.types = ",".join(str(value) for value in self.types)
        elif isinstance(self.types, dict):
            self.types = json_dumps_db(self.types)


@dataclass
class TblJobTransCopy:
    trans_id: uuid.UUID
    job_txn_id: Optional[uuid.UUID] = None
    id: Optional[uuid.UUID] = None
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
    created_by: Optional[str] = None
    created_at: Optional[datetime] = None
    modified_by: Optional[str] = None
    modified_at: Optional[datetime] = None
    trans_objects: list[TblTransObject] = field(default_factory=list, repr=False)

    DB_COLUMNS: ClassVar[tuple[str, ...]] = (
        "job_txn_id",
        "trans_id",
        "loc_id",
        "zone_index",
        "trajectory_index",
        "sequence_index",
        "start_frame",
        "end_frame",
        "lane",
        "track_points_count",
        "wheel_records_count",
        "interval_start",
        "payload",
        "created_by",
        "created_at",
        "modified_by",
        "modified_at",
    )
    TABLE: str = field(default="tbl_job_trans", init=False, repr=False)
    SCHEMA: str = field(default="public", init=False, repr=False)

    def __post_init__(self) -> None:
        if self.job_txn_id is None:
            self.job_txn_id = self.id or new_uuid()
        self.id = self.job_txn_id

    @classmethod
    def build(
        cls,
        *,
        trans_objects: list[TblTransObject | dict[str, Any]]
        | Mapping[str, TblTransObject | dict[str, Any]]
        | None = None,
        **kwargs: Any,
    ) -> TblJobTransCopy:
        parent = cls(**kwargs)
        children = cls._normalize_trans_objects(trans_objects)
        for child in children:
            child.job_txn_id = parent.job_txn_id
            child.trans_id = parent.job_txn_id
        parent.trans_objects = children
        return parent

    @staticmethod
    def _normalize_trans_objects(
        trans_objects: list[TblTransObject | dict[str, Any]]
        | Mapping[str, TblTransObject | dict[str, Any]]
        | None,
    ) -> list[TblTransObject]:
        if trans_objects is None:
            return []
        items = trans_objects.values() if isinstance(trans_objects, Mapping) else trans_objects
        normalized: list[TblTransObject] = []
        for item in items:
            if isinstance(item, TblTransObject):
                normalized.append(item)
            elif isinstance(item, dict):
                payload = dict(item)
                payload.setdefault("job_txn_id", None)
                normalized.append(TblTransObject(**payload))
            else:
                raise TypeError("trans_objects must contain TblTransObject or dict items")
        return normalized
