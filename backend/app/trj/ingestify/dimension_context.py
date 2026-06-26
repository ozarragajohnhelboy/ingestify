"""Dimension prep for ingestify TRJ pipeline."""
from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.services import job_trans_store
from app.services.vehicle_type_lookup import VehicleTypeResolver
from app.services.vehicle_type_seed import ensure_vehicle_types_ready
from app.trj.ingestify.trj_parser import TrjUploadForm
from app.trj.ingestify.upload_mappers import _canonical_type_code


def prepare_trj_dimension_context(
    db: Session,
    *,
    form: TrjUploadForm,
    created_by: str,
    project_id: str | None = None,
    location_id: str | None = None,
) -> dict[str, Any]:
    project_code = (project_id or "").strip()
    location_code = (location_id or "").strip()
    zone_ids: dict[str, uuid.UUID] = {}
    vehicle_type_ids: dict[str, uuid.UUID] = {}
    proj_id: uuid.UUID | None = None
    loc_id: uuid.UUID | None = None

    if not project_code or not location_code:
        return {
            "project_code": None,
            "location_id": None,
            "proj_id": None,
            "loc_id": None,
            "zone_ids": zone_ids,
            "vehicle_type_ids": vehicle_type_ids,
        }

    project = job_trans_store.ensure_project(db, project_code, created_by=created_by)
    proj_id = project.proj_id if project else None
    loc_id = job_trans_store.ensure_trj_loc_id(
        db,
        project_ref=project_code,
        location_index=location_code,
    )

    zone_names: set[str] = set()
    type_codes: set[str] = set()
    for row in form.parsed_rows:
        zone_name = str(row.get("zone_name") or "").strip()
        if zone_name:
            zone_names.add(zone_name)
        for trans_object in row.get("trans_objects") or []:
            type_code = _canonical_type_code(trans_object.get("types"))
            if type_code:
                type_codes.add(type_code.upper())

    for zone_name in sorted(zone_names):
        zone = job_trans_store.ensure_zone(db, zone_name=zone_name, zone_index=None, zone_type="trj")
        if zone is not None:
            zone_ids[zone_name] = zone.zone_id

    resolver = VehicleTypeResolver(db.connection())
    ensure_vehicle_types_ready(db.connection())
    for type_code in sorted(type_codes):
        _, vehicle_type_id = resolver.resolve({"types": type_code}, object_name=form.filename)
        if vehicle_type_id:
            vehicle_type_ids[type_code] = uuid.UUID(str(vehicle_type_id))

    db.flush()
    return {
        "project_code": project_code,
        "location_id": location_code,
        "proj_id": proj_id,
        "loc_id": loc_id,
        "zone_ids": zone_ids,
        "vehicle_type_ids": vehicle_type_ids,
    }
