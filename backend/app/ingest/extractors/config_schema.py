"""YAML/JSON mapping schema for configuration-driven extractors."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(slots=True)
class ColumnMap:
    """Maps source header aliases → canonical field names."""

    obs_timestamp: list[str] = field(default_factory=lambda: ["obs_timestamp", "timestamp", "interval", "date_time", "datetime"])
    value: list[str] = field(default_factory=lambda: ["value", "count", "volume", "total"])
    metric: list[str] = field(default_factory=lambda: ["metric", "metric_name"])
    movement: list[str] = field(default_factory=lambda: ["movement", "movement_code", "turn"])
    direction: list[str] = field(default_factory=lambda: ["direction", "dir", "approach"])
    vehicle_class: list[str] = field(default_factory=lambda: ["class", "class_code", "vehicle_class", "veh_class"])
    lane: list[str] = field(default_factory=lambda: ["lane", "lane_code"])
    segment: list[str] = field(default_factory=lambda: ["segment", "segment_id"])

    # Wide-format: movement/class columns expand into multiple observations per row
    wide_value_columns: list[str] = field(default_factory=list)
    wide_value_prefixes: list[str] = field(default_factory=list)
    wide_column_as: str = "movement"  # movement | vehicle_class | direction | lane

    # Metadata fields pulled from first matching row or dedicated columns
    project_id: list[str] = field(default_factory=lambda: ["project_id", "project", "proj_id"])
    station_id: list[str] = field(default_factory=lambda: ["station_id", "station", "site_id"])
    intersection_int_id: list[str] = field(default_factory=lambda: ["intersection_int_id", "intid", "location_index"])
    location_on: list[str] = field(default_factory=lambda: ["location_on", "location", "site_name"])
    interval_min: list[str] = field(default_factory=lambda: ["interval_min", "interval_minutes"])
    deliverable_type: list[str] = field(default_factory=lambda: ["deliverable_type", "type"])


@dataclass(slots=True)
class ExtractorConfig:
    id: str
    deliverable_type: str
    priority: int = 50
    required_headers: list[str] = field(default_factory=list)
    any_of_headers: list[str] = field(default_factory=list)
    forbidden_headers: list[str] = field(default_factory=list)
    default_metric: str = "Volume Count"
    columns: ColumnMap = field(default_factory=ColumnMap)
    min_confidence: float = 0.55
    # When true, column headers that parse as times-of-day (e.g. "06:00:00") are each
    # treated as a timestamp for that column's values, instead of a dedicated date/time
    # column — used for "hour-of-day across the top" layouts (e.g. parking occupancy).
    time_wide: bool = False


def config_from_dict(data: dict[str, Any]) -> ExtractorConfig:
    cols = data.get("columns") or {}
    column_map = ColumnMap(
        **{
            k: v
            for k, v in cols.items()
            if k in ColumnMap.__dataclass_fields__  # type: ignore[attr-defined]
        }
    )
    return ExtractorConfig(
        id=str(data["id"]),
        deliverable_type=str(data["deliverable_type"]),
        priority=int(data.get("priority", 50)),
        required_headers=[str(x).lower() for x in data.get("required_headers") or []],
        any_of_headers=[str(x).lower() for x in data.get("any_of_headers") or []],
        forbidden_headers=[str(x).lower() for x in data.get("forbidden_headers") or []],
        default_metric=str(data.get("default_metric") or "Volume Count"),
        columns=column_map,
        min_confidence=float(data.get("min_confidence", 0.55)),
        time_wide=bool(data.get("time_wide", False)),
    )
