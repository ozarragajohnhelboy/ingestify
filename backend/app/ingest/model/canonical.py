"""Canonical deliverable dataset — one shape for every deliverable type."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Any


@dataclass(slots=True)
class StudyMetadata:
    deliverable_type: str
    project_id: str | None = None
    segment_id: str | None = None
    node_id: str | None = None
    station_id: str | None = None
    intersection_int_id: str | None = None
    location_on: str | None = None
    location_from: str | None = None
    location_to: str | None = None
    city: str | None = None
    borough_code: int | None = None
    fhwa_code: int | None = None
    control_type: str | None = None
    latitude: Decimal | None = None
    longitude: Decimal | None = None
    interval_min: int | None = None
    machine_number: str | None = None
    study_date: datetime | None = None
    notes: str | None = None
    source_file: str | None = None
    worksheet: str | None = None
    extras: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class Observation:
    """Long-format fact: one metric value at one timestamp with optional dimensions."""

    obs_timestamp: datetime
    metric: str
    value: Decimal | None
    movement: str | None = None
    direction: str | None = None
    vehicle_class: str | None = None
    fhwa_class_number: int | None = None
    lane: str | None = None
    segment: str | None = None
    approach: str | None = None
    # Origin-Destination layouts state the entered/exited leg directly instead of
    # encoding it in a movement code.
    entry_name: str | None = None
    exit_name: str | None = None
    worksheet: str | None = None
    source_file: str | None = None
    dimensions: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class CanonicalDataset:
    metadata: StudyMetadata
    observations: list[Observation] = field(default_factory=list)
    source_format: str = "unknown"
    extractor_id: str = "unknown"
    warnings: list[str] = field(default_factory=list)

    @property
    def row_count(self) -> int:
        return len(self.observations)
