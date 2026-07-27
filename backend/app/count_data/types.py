"""Observation row extracted from parsed deliverables for star-schema load."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal


@dataclass(frozen=True, slots=True)
class CountObservation:
    obs_timestamp: datetime
    value: Decimal
    metric_name: str = "Volume Count"
    movement_code: str | None = None
    class_code: str | None = "Auto"
    fhwa_class_number: int | None = None
    worksheet: str | None = None
    source_file: str | None = None
