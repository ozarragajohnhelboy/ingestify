"""Dimension prep for ingestify TRJ pipeline."""
from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.services import job_trans_store
from app.services.vehicle_type_lookup import VehicleTypeResolver
from app.trj.ingestify.upload_mappers import _type_code_tokens
from app.trj.trj_identity import normalize_trj_identifier, validate_trj_identifier
from app.trj.ingestify.trj_parser import TrjUploadForm


def prepare_trj_dimension_context(
    db: Session,
    *,
    form: TrjUploadForm,
    created_by: str,
    project_id: str | None = None,
    location_id: str | None = None,
    location_ids: list[str] | None = None,
    base_context: dict[str, Any] | None = None,
    vehicle_type_resolver: VehicleTypeResolver | None = None,
) -> dict[str, Any]:
    project_code = normalize_trj_identifier(project_id)
    location_code = normalize_trj_identifier(location_id)
    zone_ids: dict[str, uuid.UUID] = {}
    loc_ids_by_zone: dict[int, uuid.UUID | None] = {}
    vehicle_type_ids: dict[str, uuid.UUID] = {}
    proj_id: uuid.UUID | None = None
    loc_id: uuid.UUID | None = None

    if not project_code or not location_code:
        return {
            "project_code": None,
            "location_id": None,
            "proj_id": None,
            "loc_id": None,
            "loc_ids_by_zone": loc_ids_by_zone,
            "zone_ids": zone_ids,
            "vehicle_type_ids": vehicle_type_ids,
        }

    if base_context:
        proj_id = base_context.get("proj_id")
        loc_id = base_context.get("loc_id")
        loc_ids_by_zone = dict(base_context.get("loc_ids_by_zone") or {})
    else:
        project_code = validate_trj_identifier(project_code, "Project ID")
        location_code = validate_trj_identifier(location_code, "Location / Custom ID")
        project = job_trans_store.ensure_project(
            db,
            project_code,
            created_by=created_by,
            parse_project_ref=False,
        )
        proj_id = project.proj_id if project else None
        resolved_location_ids = location_ids or [location_code]
        loc_ids_by_zone = {
            zone_index: job_trans_store.ensure_trj_loc_id(
                db,
                project_ref=project.proj_id if project else project_code,
                location_index=validate_trj_identifier(
                    value,
                    f"Location / Custom ID for Zone {zone_index}",
                ),
            )
            for zone_index, value in enumerate(resolved_location_ids)
        }
        loc_id = loc_ids_by_zone.get(0)

    zone_names: set[str] = set()
    for row in form.parsed_rows:
        zone_name = str(row.get("zone_name") or "").strip()
        if zone_name:
            zone_names.add(zone_name)

    for zone_name in sorted(zone_names):
        zone = job_trans_store.ensure_zone(db, zone_name=zone_name, zone_index=None, zone_type="trj")
        if zone is not None:
            zone_ids[zone_name] = zone.zone_id

    # Resolve every distinct type token in this file to dim_vehicle_type.vehicle_type_id
    # (e.g. FHWA1..FHWA13, BIKE) so tbl_trans_object.vehicle_type_id isn't left NULL.
    # Unmatched tokens (no seeded dim_vehicle_type row) safely resolve to no entry —
    # map_trj_parsed_rows falls back to NULL for those, same as before this change.
    # Reuse the run-level resolver when given (it already did the one-time
    # dim_vehicle_type snapshot + schema-ensure DDL) instead of re-running
    # that per file, which would otherwise re-run DDL under per-file concurrency.
    tokens: set[str] = set()
    for row in form.parsed_rows:
        for child in row.get("trans_objects") or []:
            tokens.update(_type_code_tokens(child.get("types")))
    if tokens:
        resolver = vehicle_type_resolver or VehicleTypeResolver(db)
        for token in tokens:
            _, resolved_id = resolver.resolve({"types": [token]})
            if resolved_id:
                vehicle_type_ids[token.upper()] = uuid.UUID(resolved_id)

    db.flush()
    return {
        "project_code": project_code,
        "location_id": location_code,
        "proj_id": proj_id,
        "loc_id": loc_id,
        "loc_ids_by_zone": loc_ids_by_zone,
        "zone_ids": zone_ids,
        "vehicle_type_ids": vehicle_type_ids,
    }
