"""Optional deliverable extract via Rust ingest-worker (off by default; Python ExtractorRegistry is canonical)."""
from __future__ import annotations

import base64
import logging
from datetime import datetime
from decimal import Decimal
from typing import Any

from app import ingest_config
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.services import rust_ingest_bridge

logger = logging.getLogger(__name__)


def _parse_ts(raw: str | None) -> datetime | None:
    if not raw:
        return None
    text = str(raw).strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None


def _dec(raw: Any) -> Decimal | None:
    if raw is None or str(raw).strip() == "":
        return None
    try:
        return Decimal(str(raw))
    except Exception:
        return None


def _metadata_from_dict(data: dict[str, Any]) -> StudyMetadata:
    return StudyMetadata(
        deliverable_type=str(data.get("deliverable_type") or ""),
        project_id=data.get("project_id"),
        segment_id=data.get("segment_id"),
        node_id=data.get("node_id"),
        station_id=data.get("station_id"),
        intersection_int_id=data.get("intersection_int_id"),
        location_on=data.get("location_on"),
        location_from=data.get("location_from"),
        location_to=data.get("location_to"),
        city=data.get("city"),
        borough_code=data.get("borough_code"),
        fhwa_code=data.get("fhwa_code"),
        control_type=data.get("control_type"),
        latitude=_dec(data.get("latitude")),
        longitude=_dec(data.get("longitude")),
        interval_min=data.get("interval_min"),
        machine_number=data.get("machine_number"),
        study_date=_parse_ts(data.get("study_date")),
        notes=data.get("notes"),
        source_file=data.get("source_file"),
        worksheet=data.get("worksheet"),
        extras=dict(data.get("extras") or {}),
    )


def _observation_from_dict(data: dict[str, Any]) -> Observation:
    ts = _parse_ts(data.get("obs_timestamp"))
    if ts is None:
        raise ValueError("observation missing obs_timestamp")
    return Observation(
        obs_timestamp=ts,
        metric=str(data.get("metric") or ""),
        value=_dec(data.get("value")),
        movement=data.get("movement"),
        direction=data.get("direction"),
        vehicle_class=data.get("vehicle_class"),
        fhwa_class_number=data.get("fhwa_class_number"),
        lane=data.get("lane"),
        segment=data.get("segment"),
        approach=data.get("approach"),
        entry_name=data.get("entry_name"),
        exit_name=data.get("exit_name"),
        worksheet=data.get("worksheet"),
        source_file=data.get("source_file"),
        dimensions=dict(data.get("dimensions") or {}),
    )


def dataset_from_worker_payload(payload: dict[str, Any]) -> tuple[CanonicalDataset, float, str]:
    dataset_blob = payload.get("dataset") or {}
    meta = _metadata_from_dict(dataset_blob.get("metadata") or {})
    observations = [_observation_from_dict(row) for row in dataset_blob.get("observations") or []]
    dataset = CanonicalDataset(
        metadata=meta,
        observations=observations,
        source_format=str(dataset_blob.get("source_format") or "unknown"),
        extractor_id=str(dataset_blob.get("extractor_id") or payload.get("extractor_id") or "unknown"),
        warnings=[str(w) for w in dataset_blob.get("warnings") or []],
    )
    confidence = float(payload.get("confidence") or 0.0)
    extractor_id = str(payload.get("extractor_id") or dataset.extractor_id)
    return dataset, confidence, extractor_id


def try_extract_via_rust(
    *,
    filename: str,
    payload: bytes,
    project_hint: str | None = None,
    deliv_type_override: str | None = None,
    extractor_hints: list[str] | None = None,
) -> tuple[CanonicalDataset, float, str] | None:
    """Run deliverable_extract in ingest-worker. None → use in-process Python pipeline."""
    if not ingest_config.DELIVERABLE_RUST_EXTRACT_ENABLED:
        return None
    if not rust_ingest_bridge.resolve_binary_path():
        return None

    job = {
        "format": "deliverable_extract",
        "filename": filename,
        "payload_b64": base64.b64encode(payload).decode("ascii"),
        "project_hint": project_hint or "",
        "deliv_type_override": deliv_type_override or "",
        "extractor_hints": list(extractor_hints or []),
        "timeout_seconds": 900.0,
    }
    try:
        result = rust_ingest_bridge.submit_job_sync(job)
    except Exception as exc:
        logger.warning("Rust deliverable_extract unavailable: %s", exc)
        return None
    if not result or result.get("status") != "ok" or not result.get("dataset"):
        reason = (result or {}).get("reason") or "worker unavailable"
        logger.info(
            "Rust deliverable_extract skipped: %s (extractor_hints=%s)",
            reason,
            list(extractor_hints or []),
        )
        return None
    try:
        return dataset_from_worker_payload(result)
    except Exception as exc:
        logger.warning("Rust deliverable_extract returned invalid dataset: %s", exc)
        return None
