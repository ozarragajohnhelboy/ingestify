"""Load CanonicalDataset into deliverable star schema (parallel to raw uploads)."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.count_data.lookups import (
    DelivVehicleTypeResolver,
    ensure_deliv_loc_id,
    ensure_deliv_proj_id,
    ensure_deliv_type_id,
    fact_fields_from_observation,
    interval_payload,
    location_index_from_study_fields,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.models.db import DelivJobTrans, DelivTransObject, DimDelivJobTrans


def _worksheet_key(obs: Observation, meta: StudyMetadata) -> str | None:
    raw = obs.worksheet or meta.worksheet
    if raw is None:
        return None
    text = str(raw).strip()
    return text or None


def _find_by_file_hash(db: Session, file_hash: str) -> DimDelivJobTrans | None:
    return db.scalars(
        select(DimDelivJobTrans).where(func.lower(DimDelivJobTrans.file_hash) == file_hash)
    ).first()


def load_canonical_dataset(
    db: Session,
    *,
    dataset: CanonicalDataset,
    filename: str,
    file_hash: str,
    file_size: int,
    created_by: str | None,
    project_code: str | None = None,
) -> dict[str, Any]:
    normalized_hash = str(file_hash or "").strip().lower()
    existing = _find_by_file_hash(db, normalized_hash)
    if existing and existing.status == "LOADED":
        study = db.scalars(
            select(DelivJobTrans).where(DelivJobTrans.trans_id == existing.trans_id)
        ).first()
        return {
            "ok": True,
            "ingest_id": str(existing.trans_id),
            "study_id": str(study.job_txn_id) if study else None,
            "study_ids": [str(study.job_txn_id)] if study else [],
            "fact_count": int(existing.row_count or 0),
            "status": "duplicate",
            "message": "File already ingested (same SHA-256 hash).",
            "extractor_id": dataset.extractor_id,
        }

    actor = created_by or "system"
    source_file = Path(filename).name
    meta = dataset.metadata
    resolved_project = project_code or meta.project_id
    deliv_type_id = ensure_deliv_type_id(db, meta.deliverable_type)
    proj_id = ensure_deliv_proj_id(db, resolved_project, created_by=actor)
    loc_index = location_index_from_study_fields(
        station_id=meta.station_id,
        intersection_int_id=meta.intersection_int_id,
        node_id=meta.node_id,
        segment_id=meta.segment_id,
        location_on=meta.location_on,
    )
    loc_id = ensure_deliv_loc_id(
        db,
        proj_id=proj_id,
        location_index=loc_index,
        city=meta.city,
        payload={
            key: value
            for key, value in {
                "location_from": meta.location_from,
                "location_to": meta.location_to,
                "borough_code": meta.borough_code,
                "latitude": str(meta.latitude) if meta.latitude is not None else None,
                "longitude": str(meta.longitude) if meta.longitude is not None else None,
            }.items()
            if value is not None
        }
        or None,
    )

    grouped: dict[tuple[str | None, datetime], list[Observation]] = defaultdict(list)
    for obs in dataset.observations:
        grouped[(_worksheet_key(obs, meta), obs.obs_timestamp)].append(obs)

    ingest = existing or DimDelivJobTrans(
        trans_id=uuid.uuid4(),
        proj_id=proj_id,
        deliv_type_id=deliv_type_id,
        file_name=source_file,
        file_hash=normalized_hash,
        status="LOADED",
        row_count=0,
        created_by=actor,
    )
    ingest.file_name = source_file
    ingest.proj_id = proj_id
    ingest.deliv_type_id = deliv_type_id
    ingest.file_hash = normalized_hash
    ingest.status = "LOADED"
    ingest.row_count = 0
    ingest.created_by = actor
    ingest.payload = {
        "deliverable_type": meta.deliverable_type,
        "source_format": dataset.source_format,
        "extractor_id": dataset.extractor_id,
        "file_size_bytes": file_size,
        "worksheets": sorted({ws for ws, _ts in grouped.keys() if ws}),
    }
    if not existing:
        db.add(ingest)
    db.flush()

    resolver = DelivVehicleTypeResolver(db)

    study_ids: list[str] = []
    count = 0
    for (worksheet, ts), obs_list in grouped.items():
        study = DelivJobTrans(
            trans_id=ingest.trans_id,
            loc_id=loc_id,
            interval_start=ts,
            payload=interval_payload(worksheet=worksheet, observations=obs_list),
            created_by=actor,
        )
        db.add(study)
        db.flush()
        study_ids.append(str(study.job_txn_id))

        for obs in obs_list:
            db.add(
                DelivTransObject(
                    job_txn_id=study.job_txn_id,
                    **fact_fields_from_observation(db, obs, filename=source_file, resolver=resolver),
                )
            )
            count += 1

    ingest.row_count = count
    db.flush()
    return {
        "ok": True,
        "ingest_id": str(ingest.trans_id),
        "study_id": study_ids[0] if study_ids else None,
        "study_ids": study_ids,
        "fact_count": count,
        "status": "loaded",
        "message": None,
        "extractor_id": dataset.extractor_id,
        "deliverable_type": meta.deliverable_type,
        "source_format": dataset.source_format,
        "worksheets": sorted({ws for ws, _ts in grouped.keys() if ws}),
        "proj_id": str(proj_id) if proj_id else None,
        "loc_id": str(loc_id) if loc_id else None,
    }
