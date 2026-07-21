"""Resolve / auto-register dim_movement, dim_class, dim_metric rows."""

from __future__ import annotations

import re
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.db import DimClass, DimMetric, DimMovement

_FHWA_CLASS_RE = re.compile(r"^FHWA(\d{1,2})$", re.IGNORECASE)


def ensure_metric_id(db: Session, metric_name: str, *, unit: str | None = None) -> uuid.UUID:
    name = str(metric_name or "Volume Count").strip()
    row = db.scalars(select(DimMetric).where(DimMetric.metric_name == name)).first()
    if row:
        return row.metric_id
    defaults = {
        "Volume Count": "vehicles",
        "Pedestrian Count": "peds",
        "Bike Count": "bikes",
        "Speed Observation": "mph",
        "Speed Bin Count": "vehicles",
    }
    row = DimMetric(metric_name=name, unit=unit or defaults.get(name, "count"))
    db.add(row)
    db.flush()
    return row.metric_id


def ensure_movement_id(db: Session, movement_code: str | None) -> uuid.UUID | None:
    code = str(movement_code or "").strip().upper()
    if not code:
        return None
    row = db.scalars(select(DimMovement).where(DimMovement.movement_code == code)).first()
    if row:
        return row.movement_id
    row = DimMovement(movement_code=code)
    db.add(row)
    db.flush()
    return row.movement_id


def _fhwa_number(class_code: str) -> int | None:
    match = _FHWA_CLASS_RE.match(class_code.strip())
    if not match:
        return None
    return int(match.group(1))


def ensure_class_id(
    db: Session,
    class_code: str | None,
    *,
    fhwa_class_number: int | None = None,
) -> uuid.UUID | None:
    code = str(class_code or "").strip()
    if not code:
        return None
    row = db.scalars(select(DimClass).where(DimClass.class_code == code)).first()
    if row:
        return row.class_id
    fhwa = fhwa_class_number if fhwa_class_number is not None else _fhwa_number(code)
    row = DimClass(class_code=code, fhwa_class_number=fhwa)
    db.add(row)
    db.flush()
    return row.class_id
