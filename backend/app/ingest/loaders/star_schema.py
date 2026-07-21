"""Load CanonicalDataset into tbl_ingest_log / dim_study / tbl_count_observation."""

from __future__ import annotations

import uuid
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.count_data.lookups import ensure_class_id, ensure_metric_id, ensure_movement_id
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.models.db import DimStudy, FactCountObservation, IngestLog


def _worksheet_key(obs: Observation, meta: StudyMetadata) -> str | None:
    raw = obs.worksheet or meta.worksheet
    if raw is None:
        return None
    text = str(raw).strip()
    return text or None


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
    existing = db.scalars(select(IngestLog).where(IngestLog.file_hash == normalized_hash)).first()
    if existing and existing.status == "LOADED":
        study = db.scalars(select(DimStudy).where(DimStudy.ingest_id == existing.ingest_id)).first()
        return {
            "ok": True,
            "ingest_id": str(existing.ingest_id),
            "study_id": str(study.study_id) if study else None,
            "study_ids": [str(study.study_id)] if study else [],
            "fact_count": existing.row_count or 0,
            "status": "duplicate",
            "message": "File already ingested (same SHA-256 hash).",
            "extractor_id": dataset.extractor_id,
        }

    actor = created_by or "system"
    source_file = Path(filename).name
    ingest = existing or IngestLog(
        ingest_id=uuid.uuid4(),
        file_name=source_file,
        file_hash=normalized_hash,
        file_size_bytes=file_size,
        deliverable_type_detected=dataset.metadata.deliverable_type,
        status="LOADED",
        ingested_by=actor,
    )
    if not existing:
        db.add(ingest)
    else:
        ingest.status = "LOADED"
        ingest.error_message = None
        ingest.deliverable_type_detected = dataset.metadata.deliverable_type
        ingest.file_name = source_file
    db.flush()

    meta = dataset.metadata
    grouped: dict[str | None, list[Observation]] = defaultdict(list)
    for obs in dataset.observations:
        grouped[_worksheet_key(obs, meta)].append(obs)

    metric_cache: dict[str, uuid.UUID] = {}
    movement_cache: dict[str, uuid.UUID | None] = {}
    class_cache: dict[str, uuid.UUID | None] = {}
    study_ids: list[str] = []
    count = 0

    for worksheet, obs_list in grouped.items():
        study = DimStudy(
            ingest_id=ingest.ingest_id,
            deliverable_type=meta.deliverable_type,
            project_id=meta.project_id or project_code,
            segment_id=meta.segment_id,
            node_id=meta.node_id,
            station_id=meta.station_id,
            intersection_int_id=meta.intersection_int_id,
            location_on=meta.location_on,
            location_from=meta.location_from,
            location_to=meta.location_to,
            city=meta.city,
            borough_code=meta.borough_code,
            fhwa_code=meta.fhwa_code,
            control_type=meta.control_type,
            latitude=meta.latitude,
            longitude=meta.longitude,
            interval_min=meta.interval_min,
            machine_number=meta.machine_number,
            source_file=meta.source_file or source_file,
            worksheet=worksheet,
            notes=meta.notes,
            created_by=actor,
        )
        db.add(study)
        db.flush()
        study_ids.append(str(study.study_id))

        for obs in obs_list:
            metric_key = obs.metric or "Volume Count"
            if metric_key not in metric_cache:
                metric_cache[metric_key] = ensure_metric_id(db, metric_key)
            movement_key = (obs.movement or obs.direction or "").upper()
            if movement_key not in movement_cache:
                movement_cache[movement_key] = ensure_movement_id(db, movement_key or None)
            class_key = obs.vehicle_class or ""
            if class_key not in class_cache:
                class_cache[class_key] = ensure_class_id(
                    db, obs.vehicle_class, fhwa_class_number=obs.fhwa_class_number
                )
            db.add(
                FactCountObservation(
                    study_id=study.study_id,
                    ingest_id=ingest.ingest_id,
                    movement_id=movement_cache[movement_key],
                    class_id=class_cache[class_key],
                    metric_id=metric_cache[metric_key],
                    obs_timestamp=obs.obs_timestamp,
                    value=obs.value if isinstance(obs.value, Decimal) else Decimal(str(obs.value)),
                    created_by=actor,
                )
            )
            count += 1

    ingest.row_count = count
    db.flush()
    return {
        "ok": True,
        "ingest_id": str(ingest.ingest_id),
        "study_id": study_ids[0] if study_ids else None,
        "study_ids": study_ids,
        "fact_count": count,
        "status": "loaded",
        "message": None,
        "extractor_id": dataset.extractor_id,
        "deliverable_type": meta.deliverable_type,
        "source_format": dataset.source_format,
        "worksheets": [ws for ws in grouped.keys() if ws],
    }
