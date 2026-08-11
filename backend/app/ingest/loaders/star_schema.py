"""Load CanonicalDataset into deliverable facts using shared dim_job_trans."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.count_data.lookups import (
    VehicleTypeResolver,
    ensure_deliv_loc_id,
    ensure_deliv_proj_id,
    fact_fields_from_observation,
    interval_payload,
    resolve_deliv_location_index,
    should_skip_observation_for_plot,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.models.db import DelivJobTrans, DelivTransObject, DimJobTrans
from app.services.interval_time import interval_start_for_db

DELIVERABLE_SOURCE = "deliverable"


def _worksheet_key(obs: Observation, meta: StudyMetadata) -> str | None:
    raw = obs.worksheet or meta.worksheet
    if raw is None:
        return None
    text = str(raw).strip()
    return text or None


def _payload_status(row: DimJobTrans) -> str:
    return str(row._payload_get("status") or "").strip().upper() or "pending"


def _payload_row_count(row: DimJobTrans) -> int:
    try:
        return int(row._payload_get("row_count") or 0)
    except (TypeError, ValueError):
        return 0


def _find_by_file_hash(db: Session, file_hash: str) -> DimJobTrans | None:
    normalized = str(file_hash or "").strip().lower()
    if not normalized:
        return None
    return db.scalars(
        select(DimJobTrans)
        .where(DimJobTrans.source == DELIVERABLE_SOURCE)
        .where(func.lower(DimJobTrans.payload["file_hash"].astext) == normalized)
        .limit(1)
    ).first()


def _backfill_deliv_job_trans_loc_id(db: Session, *, trans_id: uuid.UUID, loc_id: uuid.UUID) -> None:
    rows = db.scalars(select(DelivJobTrans).where(DelivJobTrans.trans_id == trans_id)).all()
    for row in rows:
        if row.loc_id is None:
            row.loc_id = loc_id
    db.flush()


def load_canonical_dataset(
    db: Session,
    *,
    dataset: CanonicalDataset,
    filename: str,
    file_hash: str,
    file_size: int,
    created_by: str | None,
    project_code: str | None = None,
    location_index: str | None = None,
    allow_duplicate_reingest: bool = False,
) -> dict[str, Any]:
    normalized_hash = str(file_hash or "").strip().lower()
    existing = None if allow_duplicate_reingest else _find_by_file_hash(db, normalized_hash)
    meta = dataset.metadata
    resolved_project = project_code or meta.project_id
    actor = created_by or "system"
    loc_index = resolve_deliv_location_index(
        ui_location_index=location_index,
        station_id=meta.station_id,
        intersection_int_id=meta.intersection_int_id,
        node_id=meta.node_id,
        segment_id=meta.segment_id,
        location_on=meta.location_on,
    )
    proj_id = ensure_deliv_proj_id(db, resolved_project, created_by=actor)
    loc_payload = {
        key: value
        for key, value in {
            "location_from": meta.location_from,
            "location_to": meta.location_to,
            "borough_code": meta.borough_code,
            "latitude": str(meta.latitude) if meta.latitude is not None else None,
            "longitude": str(meta.longitude) if meta.longitude is not None else None,
        }.items()
        if value is not None
    } or None
    loc_id = ensure_deliv_loc_id(
        db,
        proj_id=proj_id,
        location_index=loc_index,
        city=meta.city,
        payload=loc_payload,
    )
    if existing and _payload_status(existing) == "LOADED":
        if loc_index:
            existing._payload_set("loc_index", loc_index)
        if loc_id:
            _backfill_deliv_job_trans_loc_id(db, trans_id=existing.trans_id, loc_id=loc_id)
        study = db.scalars(
            select(DelivJobTrans).where(DelivJobTrans.trans_id == existing.trans_id)
        ).first()
        return {
            "ok": True,
            "ingest_id": str(existing.trans_id),
            "study_id": str(study.job_txn_id) if study else None,
            "study_ids": [str(study.job_txn_id)] if study else [],
            "fact_count": _payload_row_count(existing),
            "status": "duplicate",
            "message": "File already ingested (same SHA-256 hash).",
            "extractor_id": dataset.extractor_id,
            "proj_id": str(proj_id) if proj_id else None,
            "loc_id": str(loc_id) if loc_id else None,
            "loc_index": loc_index,
        }

    source_file = Path(filename).name

    grouped: dict[tuple[str | None, datetime], list[Observation]] = defaultdict(list)
    for obs in dataset.observations:
        if should_skip_observation_for_plot(obs):
            continue
        grouped[(_worksheet_key(obs, meta), obs.obs_timestamp)].append(obs)

    obs_worksheets = {ws for ws, _ts in grouped.keys() if ws}
    workbook_sheets = [
        str(name).strip()
        for name in (meta.extras.get("workbook_sheets") or [])
        if str(name).strip()
    ]
    # Prefer workbook order (includes hidden / empty data tabs) and keep any obs-only names.
    if workbook_sheets:
        worksheets = list(dict.fromkeys([*workbook_sheets, *sorted(obs_worksheets - set(workbook_sheets))]))
    else:
        worksheets = sorted(obs_worksheets)
    worksheet_counts = {
        ws: sum(len(obs_list) for (w, _ts), obs_list in grouped.items() if w == ws)
        for ws in worksheets
    }
    ingest = existing or DimJobTrans(
        trans_id=uuid.uuid4(),
        parent_trans_id=None,
        trans_type="source_file",
        proj_id=proj_id,
        source=DELIVERABLE_SOURCE,
        capture_date=None,
        file_name=source_file,
        parsing_method=None,
        parse_date=None,
        created_by=actor,
    )
    ingest.proj_id = proj_id
    ingest.source = DELIVERABLE_SOURCE
    ingest.trans_type = "source_file"
    ingest.parent_trans_id = None
    ingest.capture_date = None
    ingest.file_name = source_file
    ingest.parsing_method = None
    ingest.parse_date = None
    ingest.created_by = actor
    # Deliverable-only fields live in payload (do not alter dim_job_trans schema).
    # Identity of this upload path is source='deliverable' — no type catalog table.
    ingest.payload = {
        "file_hash": normalized_hash,
        "content_hash": normalized_hash,
        "status": "LOADED",
        "row_count": 0,
        "source_format": dataset.source_format,
        "extractor_id": dataset.extractor_id,
        "deliverable_type": meta.deliverable_type,
        "file_size_bytes": file_size,
        "worksheets": worksheets,
        "worksheet_counts": worksheet_counts,
        "project_code": resolved_project,
        "loc_index": loc_index,
    }
    if meta.extras.get("safe_gap_time_seconds") is not None:
        ingest.payload["safe_gap_time_seconds"] = meta.extras["safe_gap_time_seconds"]
    if meta.extras.get("source_mode"):
        ingest.payload["source_mode"] = meta.extras["source_mode"]
    if meta.interval_min is not None:
        ingest.payload["interval_min"] = meta.interval_min
    if not existing:
        db.add(ingest)
    db.flush()

    resolver = VehicleTypeResolver(db, auto_register=True)
    study_ids: list[str] = []
    count = 0
    for (worksheet, ts), obs_list in grouped.items():
        study = DelivJobTrans(
            trans_id=ingest.trans_id,
            loc_id=loc_id,
            interval_start=interval_start_for_db(ts),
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

    ingest._payload_set("row_count", count)
    ingest._payload_set("status", "LOADED")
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
        "worksheets": worksheets,
        "worksheet_counts": worksheet_counts,
        "proj_id": str(proj_id) if proj_id else None,
        "loc_id": str(loc_id) if loc_id else None,
        "loc_index": loc_index,
    }
