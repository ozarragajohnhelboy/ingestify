"""Resolve deliverable dims and map observations to fact columns."""

from __future__ import annotations

import json
import uuid
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.deliverable.deliverable_types import deliverable_type_uuid
from app.models.db import DimDelivLoc, DimDelivProj, DimDelivType, DimDelivVehicleType
from app.services.project_identity import parse_project_code
from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED

if TYPE_CHECKING:
    from app.ingest.model.canonical import Observation

_FALLBACK_TYPE = "Other Final Deliverable"


def ensure_deliv_type_id(db: Session, deliverable_type: str | None) -> uuid.UUID:
    name = str(deliverable_type or "").strip() or _FALLBACK_TYPE
    row = db.scalars(select(DimDelivType).where(DimDelivType.deliv_type_name == name)).first()
    if row:
        return row.deliv_type_id
    type_id = deliverable_type_uuid(name)
    existing_id = db.scalars(select(DimDelivType).where(DimDelivType.deliv_type_id == type_id)).first()
    if existing_id:
        return existing_id.deliv_type_id
    row = DimDelivType(deliv_type_id=type_id, deliv_type_name=name)
    db.add(row)
    db.flush()
    return row.deliv_type_id


def ensure_deliv_proj_id(
    db: Session,
    project_ref: str | None,
    *,
    created_by: str | None = None,
) -> uuid.UUID | None:
    if not project_ref:
        return None
    raw = str(project_ref).strip()
    if not raw:
        return None
    project_code = parse_project_code(raw) or raw

    existing = db.scalars(
        select(DimDelivProj).where(DimDelivProj.project_code == project_code)
    ).first()
    if existing:
        return existing.proj_id

    values: dict[str, Any] = {
        "proj_id": uuid.uuid4(),
        "project_code": project_code,
        "created_by": created_by,
    }
    db.execute(
        insert(DimDelivProj)
        .values(**values)
        .on_conflict_do_nothing(index_elements=["project_code"])
    )
    db.flush()
    row = db.scalars(select(DimDelivProj).where(DimDelivProj.project_code == project_code)).first()
    return row.proj_id if row else None


def ensure_deliv_loc_id(
    db: Session,
    *,
    proj_id: uuid.UUID | None,
    location_index: str | None,
    city: str | None = None,
    payload: dict[str, Any] | None = None,
) -> uuid.UUID | None:
    index = str(location_index or "").strip()
    if not proj_id or not index:
        return None

    existing = db.scalars(
        select(DimDelivLoc)
        .where(DimDelivLoc.proj_id == proj_id)
        .where(func.lower(DimDelivLoc.loc_index) == index.lower())
        .limit(1)
    ).first()
    if existing:
        if city and not existing.loc_city:
            existing.loc_city = city
        if payload and not existing.payload:
            existing.payload = payload
        db.flush()
        return existing.loc_id

    row = DimDelivLoc(
        proj_id=proj_id,
        loc_index=index,
        loc_city=str(city).strip() or None if city else None,
        payload=payload or None,
    )
    db.add(row)
    db.flush()
    return row.loc_id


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


def _text_storage_value(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        return json.dumps(value, default=str)
    return str(value)


def _type_tokens(obs: Observation) -> list[str]:
    tokens: list[str] = []
    if obs.vehicle_class:
        tokens.append(str(obs.vehicle_class).strip())
    if obs.fhwa_class_number is not None:
        tokens.append(f"FHWA{int(obs.fhwa_class_number)}")
    return [token for token in tokens if token]


def ensure_deliv_vehicle_types_seeded(db: Session) -> None:
    """Seed dim_deliv_vehicle_type only — never touches raw dim_vehicle_type."""
    existing = db.scalars(select(DimDelivVehicleType.vehicle_type_id).limit(1)).first()
    if existing:
        return
    for row in VEHICLE_TYPE_SEED:
        db.add(
            DimDelivVehicleType(
                vehicle_type_id=uuid.uuid4(),
                type_code=row["type_code"],
                display_name=row["display_name"],
                source_system=row["source_system"],
                category=row.get("category"),
                fhwa_number=row.get("fhwa_number"),
                manual_count_folder=row.get("manual_count_folder"),
                legacy_codes=row.get("legacy_codes"),
                sort_order=row.get("sort_order", 0),
            )
        )
    db.flush()


class DelivVehicleTypeResolver:
    """Resolve vehicle types from isolated dim_deliv_vehicle_type."""

    def __init__(self, db: Session) -> None:
        ensure_deliv_vehicle_types_seeded(db)
        self._db = db
        self._by_token: dict[str, uuid.UUID] = {}
        rows = db.scalars(select(DimDelivVehicleType).where(DimDelivVehicleType.is_active.is_(True))).all()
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
            if key.startswith("FHWA") and key in self._by_token:
                return self._by_token[key]
        return None


def resolve_vehicle_type(
    db: Session,
    obs: Observation,
    *,
    filename: str,
    resolver: DelivVehicleTypeResolver | None = None,
) -> uuid.UUID | None:
    del filename
    active = resolver or DelivVehicleTypeResolver(db)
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
    resolver: DelivVehicleTypeResolver | None = None,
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
