"""Load parsed deliverable data into tbl_ingest_log / dim_study / tbl_count_observation."""

from __future__ import annotations

import uuid
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.count_data.lookups import ensure_class_id, ensure_metric_id, ensure_movement_id
from app.count_data.transformers import transform_parsed_deliverable
from app.count_data.types import CountObservation
from app.deliverable.deliverable_parse import ParsedDeliverable
from app.models.db import DimStudy, FactCountObservation, IngestLog


def _study_fields(parsed: ParsedDeliverable, *, project_code: str | None) -> dict[str, Any]:
    summary = parsed.parse_summary or {}
    study = summary.get("study") or {}
    header = summary.get("header") or {}
    meta = summary.get("meta") or {}
    return {
        "deliverable_type": study.get("deliverable_type") or parsed.deliv_type_name,
        "project_id": study.get("project_id") or project_code or parsed.project_code,
        "segment_id": study.get("segment_id"),
        "node_id": study.get("node_id"),
        "station_id": study.get("station_id") or meta.get("site_id"),
        "intersection_int_id": study.get("intersection_int_id") or parsed.location_index,
        "location_on": study.get("location_on") or meta.get("site_name"),
        "location_from": study.get("location_from"),
        "location_to": study.get("location_to"),
        "city": study.get("city") or header.get("city"),
        "interval_min": study.get("interval_min") or parsed.interval_minutes,
        "machine_number": study.get("machine_number") or header.get("machine_number"),
        "notes": study.get("notes"),
    }


def load_count_data(
    db: Session,
    *,
    parsed: ParsedDeliverable,
    filename: str,
    file_hash: str,
    file_size: int,
    project_code: str | None,
    created_by: str | None,
    ingest_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Transform parsed deliverable → star schema. Idempotent on file_hash."""
    normalized_hash = str(file_hash or "").strip().lower()
    existing = db.scalars(
        select(IngestLog).where(IngestLog.file_hash == normalized_hash)
    ).first()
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
        }

    observations = transform_parsed_deliverable(parsed)
    source_file = Path(filename).name
    if not observations:
        ingest = existing or IngestLog(
            ingest_id=ingest_id or uuid.uuid4(),
            file_name=source_file,
            file_hash=normalized_hash,
            file_size_bytes=file_size,
            deliverable_type_detected=parsed.deliv_type_name,
            status="FAILED",
            error_message="No countable observations extracted from file.",
            ingested_by=created_by or "system",
        )
        if not existing:
            db.add(ingest)
        else:
            ingest.status = "FAILED"
            ingest.error_message = "No countable observations extracted from file."
        db.flush()
        return {
            "ok": False,
            "ingest_id": str(ingest.ingest_id),
            "study_id": None,
            "study_ids": [],
            "fact_count": 0,
            "status": "failed",
            "message": ingest.error_message,
        }

    ingest = existing or IngestLog(
        ingest_id=ingest_id or uuid.uuid4(),
        file_name=source_file,
        file_hash=normalized_hash,
        file_size_bytes=file_size,
        deliverable_type_detected=parsed.deliv_type_name,
        status="LOADED",
        ingested_by=created_by or "system",
    )
    if not existing:
        db.add(ingest)
    else:
        ingest.status = "LOADED"
        ingest.error_message = None
        ingest.file_name = source_file
    db.flush()

    base_fields = _study_fields(parsed, project_code=project_code)
    grouped: dict[str | None, list[CountObservation]] = defaultdict(list)
    for obs in observations:
        key = (obs.worksheet or "").strip() or None
        grouped[key].append(obs)

    study_ids: list[str] = []
    fact_count = 0
    actor = created_by or "system"
    for worksheet, obs_list in grouped.items():
        study = DimStudy(
            ingest_id=ingest.ingest_id,
            created_by=actor,
            source_file=source_file,
            worksheet=worksheet,
            **base_fields,
        )
        db.add(study)
        db.flush()
        study_ids.append(str(study.study_id))
        fact_count += _insert_facts(db, study.study_id, ingest.ingest_id, obs_list, created_by)

    ingest.row_count = fact_count
    db.flush()

    return {
        "ok": True,
        "ingest_id": str(ingest.ingest_id),
        "study_id": study_ids[0] if study_ids else None,
        "study_ids": study_ids,
        "fact_count": fact_count,
        "status": "loaded",
        "message": None,
        "worksheets": [ws for ws in grouped.keys() if ws],
    }


def _insert_facts(
    db: Session,
    study_id: uuid.UUID,
    ingest_id: uuid.UUID,
    observations: list[CountObservation],
    created_by: str | None,
) -> int:
    metric_cache: dict[str, uuid.UUID] = {}
    movement_cache: dict[str, uuid.UUID | None] = {}
    class_cache: dict[str, uuid.UUID | None] = {}
    actor = created_by or "system"
    count = 0
    for obs in observations:
        metric_key = obs.metric_name
        if metric_key not in metric_cache:
            metric_cache[metric_key] = ensure_metric_id(db, metric_key)
        movement_key = obs.movement_code or ""
        if movement_key not in movement_cache:
            movement_cache[movement_key] = ensure_movement_id(db, obs.movement_code)
        class_key = obs.class_code or ""
        if class_key not in class_cache:
            class_cache[class_key] = ensure_class_id(
                db, obs.class_code, fhwa_class_number=obs.fhwa_class_number
            )
        db.add(
            FactCountObservation(
                study_id=study_id,
                ingest_id=ingest_id,
                movement_id=movement_cache[movement_key],
                class_id=class_cache[class_key],
                metric_id=metric_cache[metric_key],
                obs_timestamp=obs.obs_timestamp,
                value=obs.value if isinstance(obs.value, Decimal) else Decimal(str(obs.value)),
                created_by=actor,
            )
        )
        count += 1
    return count
