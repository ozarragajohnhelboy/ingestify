"""Serialize CanonicalDataset for the Rust ingest-worker deliverable_extract job."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata


def _json_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(k): _json_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_value(v) for v in value]
    return value


def metadata_to_dict(meta: StudyMetadata) -> dict[str, Any]:
    return {
        "deliverable_type": meta.deliverable_type,
        "project_id": meta.project_id,
        "segment_id": meta.segment_id,
        "node_id": meta.node_id,
        "station_id": meta.station_id,
        "intersection_int_id": meta.intersection_int_id,
        "location_on": meta.location_on,
        "location_from": meta.location_from,
        "location_to": meta.location_to,
        "city": meta.city,
        "borough_code": meta.borough_code,
        "fhwa_code": meta.fhwa_code,
        "control_type": meta.control_type,
        "latitude": _json_value(meta.latitude),
        "longitude": _json_value(meta.longitude),
        "interval_min": meta.interval_min,
        "machine_number": meta.machine_number,
        "study_date": _json_value(meta.study_date),
        "notes": meta.notes,
        "source_file": meta.source_file,
        "worksheet": meta.worksheet,
        "extras": _json_value(meta.extras),
    }


def observation_to_dict(obs: Observation) -> dict[str, Any]:
    return {
        "obs_timestamp": obs.obs_timestamp.isoformat(),
        "metric": obs.metric,
        "value": _json_value(obs.value),
        "movement": obs.movement,
        "direction": obs.direction,
        "vehicle_class": obs.vehicle_class,
        "fhwa_class_number": obs.fhwa_class_number,
        "lane": obs.lane,
        "segment": obs.segment,
        "approach": obs.approach,
        "entry_name": obs.entry_name,
        "exit_name": obs.exit_name,
        "worksheet": obs.worksheet,
        "source_file": obs.source_file,
        "dimensions": _json_value(obs.dimensions),
    }


def canonical_dataset_to_dict(dataset: CanonicalDataset) -> dict[str, Any]:
    return {
        "metadata": metadata_to_dict(dataset.metadata),
        "observations": [observation_to_dict(o) for o in dataset.observations],
        "source_format": dataset.source_format,
        "extractor_id": dataset.extractor_id,
        "warnings": list(dataset.warnings),
    }
