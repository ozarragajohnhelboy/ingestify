"""Helpers to turn legacy ParsedDeliverable rows into CanonicalDataset observations."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from app.count_data.lookups import sync_obs_movement
from app.count_data.transformers import transform_parsed_deliverable
from app.deliverable.deliverable_parse import ParsedDeliverable
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata


def canonical_from_parsed(
    parsed: ParsedDeliverable,
    *,
    filename: str,
    extractor_id: str,
    project_hint: str | None = None,
) -> CanonicalDataset:
    summary = parsed.parse_summary or {}
    source_file = Path(filename).name
    meta = StudyMetadata(
        deliverable_type=parsed.deliv_type_name,
        project_id=parsed.project_code or project_hint,
        intersection_int_id=parsed.location_index,
        interval_min=parsed.interval_minutes,
        study_date=parsed.study_date,
        station_id=(summary.get("meta") or {}).get("site_id"),
        location_on=(summary.get("meta") or {}).get("site_name"),
        source_file=source_file,
        worksheet=(summary.get("sheet") or summary.get("worksheet")),
    )

    observations: list[Observation] = []
    worksheets: set[str] = set()
    for row in transform_parsed_deliverable(parsed):
        worksheet = row.worksheet or meta.worksheet
        if worksheet:
            worksheets.add(str(worksheet))
        obs = Observation(
            obs_timestamp=row.obs_timestamp,
            metric=row.metric_name,
            value=row.value if isinstance(row.value, Decimal) else Decimal(str(row.value)),
            movement=row.movement_code,
            direction=row.movement_code,
            vehicle_class=row.class_code,
            fhwa_class_number=row.fhwa_class_number,
            worksheet=worksheet,
            source_file=row.source_file or source_file,
        )
        sync_obs_movement(obs)
        observations.append(obs)

    if not observations:
        raise ValueError(
            f"{extractor_id}: no observations produced for {source_file} "
            f"(parsed format={summary.get('format')!r})."
        )

    if len(worksheets) == 1:
        meta.worksheet = next(iter(worksheets))
    meta.extras["worksheets"] = sorted(worksheets)

    return CanonicalDataset(
        metadata=meta,
        observations=observations,
        source_format=str(summary.get("format") or "unknown"),
        extractor_id=extractor_id,
    )
