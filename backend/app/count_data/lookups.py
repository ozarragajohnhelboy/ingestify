"""Resolve shared raw dims and map observations to deliverable fact columns."""

from __future__ import annotations

import json
import re
import uuid
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.db import DimLoc, DimVehicleType, ProjDetails
from app.services.job_trans_store import ensure_project
from app.services.vehicle_type_seed import ensure_vehicle_types_ready

if TYPE_CHECKING:
    from app.ingest.model.canonical import Observation

_DELIV_DETAIL_TYPE = "deliverable_ingest"


def ensure_deliv_proj_id(
    db: Session,
    project_ref: str | None,
    *,
    created_by: str | None = None,
) -> uuid.UUID | None:
    """Resolve or create shared dim_proj (same table as raw uploads)."""
    project = ensure_project(db, project_ref, created_by=created_by)
    return project.proj_id if project else None


def ensure_deliv_loc_id(
    db: Session,
    *,
    proj_id: uuid.UUID | None,
    location_index: str | None,
    city: str | None = None,
    payload: dict[str, Any] | None = None,
) -> uuid.UUID | None:
    """Resolve or create shared dim_loc under dim_proj."""
    index = str(location_index or "").strip()
    if not proj_id or not index:
        return None

    existing = db.scalars(
        select(DimLoc)
        .where(DimLoc.proj_id == proj_id)
        .where(func.lower(DimLoc.loc_index) == index.lower())
        .limit(1)
    ).first()
    if existing:
        if city and not existing.loc_city:
            existing.loc_city = city
        if payload and not existing.payload:
            existing.payload = payload
        db.flush()
        return existing.loc_id

    row = DimLoc(
        proj_id=proj_id,
        loc_index=index,
        loc_city=str(city).strip() or None if city else None,
        payload=payload or None,
    )
    db.add(row)
    db.flush()
    return row.loc_id


def upsert_deliv_proj_details(
    db: Session,
    *,
    proj_id: uuid.UUID | None,
    detail_desc: dict[str, Any] | str | None,
    created_by: str | None = None,
) -> uuid.UUID | None:
    """Write deliverable ingest metadata into shared tbl_proj_details."""
    if not proj_id or detail_desc is None:
        return None
    if isinstance(detail_desc, dict):
        if not detail_desc:
            return None
        text = json.dumps(detail_desc, default=str)
    else:
        text = str(detail_desc).strip()
        if not text:
            return None

    existing = db.scalars(
        select(ProjDetails)
        .where(ProjDetails.proj_id == proj_id)
        .where(ProjDetails.detail_type == _DELIV_DETAIL_TYPE)
        .limit(1)
    ).first()
    if existing:
        existing.detail_desc = text
        if created_by:
            existing.modified_by = created_by
        db.flush()
        return existing.id

    row = ProjDetails(
        proj_id=proj_id,
        detail_type=_DELIV_DETAIL_TYPE,
        detail_desc=text,
        created_by=created_by,
    )
    db.add(row)
    db.flush()
    return row.id


def location_index_from_study_fields(
    *,
    station_id: str | None = None,
    intersection_int_id: str | None = None,
    node_id: str | None = None,
    segment_id: str | None = None,
    location_on: str | None = None,
) -> str | None:
    for candidate in (station_id, intersection_int_id, node_id, segment_id, location_on):
        text = str(candidate or "").strip()
        if text:
            return text
    return None


def entry_exit_from_movement(movement: str | None) -> tuple[str | None, str | None, str | None]:
    from app.services.job_trans_store import TMC_MOVEMENT_TO_ENTRY_EXIT, apply_csv_entry_exit_for_row

    normalized = str(movement or "").strip().upper() or None
    if not normalized:
        return None, None, None

    lookup_movement = normalized
    if len(normalized) == 3 and normalized[0] in "NSEW" and normalized[2] in "LTRU":
        compact = f"{normalized[0]}{normalized[2]}"
        if compact in TMC_MOVEMENT_TO_ENTRY_EXIT:
            lookup_movement = compact

    entry_name, exit_name, _movement = apply_csv_entry_exit_for_row({"movement": lookup_movement})
    if entry_name is None and exit_name is None and lookup_movement != normalized:
        entry_name, exit_name, _movement = apply_csv_entry_exit_for_row({"movement": normalized})
    return entry_name, exit_name, normalized


_FHWA_CLASS_RE = re.compile(r"^(?:fhwa|class|cls|c|f|type|bin)?[\s_\-#]*([0-9]{1,2})$")


def fhwa_class_number_from_text(value: str | None) -> int | None:
    """Map class labels like 'CLASS 1', 'Class 13', 'F1', 'Bin 5', '7' -> FHWA number.

    Traffic classification deliverables label the FHWA 1-13 vehicle scheme in many
    ways; normalize any of them to the FHWA number so they resolve to dim_vehicle_type.
    """
    text = str(value or "").strip().lower()
    if not text:
        return None
    match = _FHWA_CLASS_RE.match(text)
    if not match:
        return None
    number = int(match.group(1))
    return number if 1 <= number <= 15 else None


def _type_tokens(obs: Observation) -> list[str]:
    tokens: list[str] = []
    fhwa_number = obs.fhwa_class_number
    if obs.vehicle_class:
        raw = str(obs.vehicle_class).strip()
        if raw:
            tokens.append(raw)
        if fhwa_number is None:
            fhwa_number = fhwa_class_number_from_text(raw)
    if fhwa_number is not None:
        tokens.append(f"FHWA{int(fhwa_number)}")
    return [token for token in tokens if token]


class VehicleTypeResolver:
    """Resolve vehicle types from shared dim_vehicle_type."""

    def __init__(self, db: Session) -> None:
        ensure_vehicle_types_ready(db.connection())
        self._by_token: dict[str, uuid.UUID] = {}
        rows = db.scalars(select(DimVehicleType).where(DimVehicleType.is_active.is_(True))).all()
        for row in rows:
            self._by_token[str(row.type_code).upper()] = row.vehicle_type_id
            if row.manual_count_folder:
                self._by_token[str(row.manual_count_folder).upper()] = row.vehicle_type_id
            for legacy in row.legacy_codes or []:
                self._by_token[str(legacy).upper()] = row.vehicle_type_id

    def resolve(self, tokens: list[str]) -> uuid.UUID | None:
        for token in tokens:
            key = str(token or "").strip().upper()
            if key and key in self._by_token:
                return self._by_token[key]
        return None


# Back-compat alias for callers/tests still using the old name.
DelivVehicleTypeResolver = VehicleTypeResolver


def resolve_vehicle_type(
    db: Session,
    obs: Observation,
    *,
    filename: str,
    resolver: VehicleTypeResolver | None = None,
) -> uuid.UUID | None:
    del filename
    active = resolver or VehicleTypeResolver(db)
    return active.resolve(_type_tokens(obs))


def is_speed_metric(metric: str | None) -> bool:
    return "speed" in str(metric or "").lower()


def count_int(value: Decimal | float | int) -> int:
    try:
        return int(Decimal(str(value)))
    except Exception:
        return 0


def speed_float(value: Decimal | float | int) -> float | None:
    try:
        return float(Decimal(str(value)))
    except Exception:
        return None


def interval_payload(*, worksheet: str | None, observations: list[Observation]) -> str | None:
    payload: dict[str, Any] = {}
    if worksheet:
        payload["worksheet"] = worksheet
    lanes = sorted({str(obs.lane).strip() for obs in observations if obs.lane})
    if lanes:
        payload["lane"] = lanes[0] if len(lanes) == 1 else lanes
    segments = sorted({str(obs.segment).strip() for obs in observations if obs.segment})
    if segments:
        payload["segment"] = segments[0] if len(segments) == 1 else segments
    return json.dumps(payload, default=str) if payload else None


def fact_fields_from_observation(
    db: Session,
    obs: Observation,
    *,
    filename: str,
    resolver: VehicleTypeResolver | None = None,
) -> dict[str, Any]:
    movement = (obs.movement or obs.direction or "").upper() or None
    entry_name, exit_name, movement = entry_exit_from_movement(movement)
    vehicle_type_id = resolve_vehicle_type(db, obs, filename=filename, resolver=resolver)
    value = obs.value if isinstance(obs.value, Decimal) else Decimal(str(obs.value))
    if is_speed_metric(obs.metric):
        return {
            "entry_name": entry_name,
            "exit_name": exit_name,
            "movement": movement,
            "vehicle_type_id": vehicle_type_id,
            "count_value": None,
            "speed": speed_float(value),
        }
    return {
        "entry_name": entry_name,
        "exit_name": exit_name,
        "movement": movement,
        "vehicle_type_id": vehicle_type_id,
        "count_value": count_int(value),
        "speed": None,
    }
