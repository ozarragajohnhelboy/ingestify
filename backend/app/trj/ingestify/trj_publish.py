"""Publish TrjUploadForm — dim via InsertPubSub, fact rows via Rust COPY.

Structured-CBOR GCS bulk ingest uses the full Rust decode path instead.
This module covers the Python-parse path (JSON/marker TRJ, local upload,
GCS events) so fact-table writes still match the old Python column values
exactly, but go through the same Rust binary COPY as BT/MetroCount.
"""
from __future__ import annotations

import json
import uuid
from concurrent.futures import Future
from datetime import datetime, timezone
from typing import Any

from app.text_chars import normalize_created_by

from app.services import rust_row_copy
from app.trj.ingestify.copy_models import DimJobTransCopy
from app.trj.ingestify.trj_parser import TrjUploadForm
from app.trj.ingestify.upload_mappers import map_trj_parsed_rows
from app.trj.ingestify.upload_record import materialize_upload_batch
from app.trj.trj_parse import _parse_start_datetime_from_object_name, _text_storage_value

_INSERT_ACK_TIMEOUT_S = 600.0
_JOB_TRANS_COLUMN_PAYLOAD_KEYS = {
    "loc_id",
    "zone_id",
    "proj_id",
    "source_type",
    "zone_index",
    "trajectory_index",
    "sequence_index",
    "start_frame",
    "end_frame",
    "entry_name",
    "exit_name",
    "types",
    "speed",
    "lane",
    "lane_idx",
    "track_points_count",
    "wheel_records_count",
    "confidence_values",
    "confs",
    "interval_start",
    "movement",
    "count_value",
}


def _clean_payload(payload: Any | None, duplicate_keys: set[str]) -> Any | None:
    if isinstance(payload, str):
        raw = payload.strip()
        if not raw:
            return None
        try:
            decoded = json.loads(raw)
        except (TypeError, ValueError, json.JSONDecodeError):
            return payload
        if not isinstance(decoded, dict):
            return payload
        payload = decoded

    if not isinstance(payload, dict):
        return payload
    cleaned = {key: value for key, value in payload.items() if key not in duplicate_keys}
    return cleaned or None


def _clean_job_payload(payload: Any | None) -> Any | None:
    return _clean_payload(payload, _JOB_TRANS_COLUMN_PAYLOAD_KEYS)


def _normalize_trj_staging(records: list[Any]) -> None:
    for record in records:
        if record.confidence_values is not None and not isinstance(record.confidence_values, str):
            record.confidence_values = _text_storage_value(record.confidence_values)
        if record.payload is not None:
            cleaned_payload = _clean_job_payload(record.payload)
            record.payload = _text_storage_value(cleaned_payload) if cleaned_payload is not None else None


def _is_unique_violation(exc: BaseException) -> bool:
    return getattr(exc, "pgcode", None) == "23505" or getattr(exc, "sqlstate", None) == "23505"


def _wait_for_ack(
    futures: Future[None] | list[Future[None]] | None,
    *,
    ignore_unique_violation: bool = False,
    timeout_s: float = _INSERT_ACK_TIMEOUT_S,
) -> None:
    if not futures:
        return
    if isinstance(futures, Future):
        futures = [futures]
    for future in futures:
        try:
            future.result(timeout=timeout_s)
        except Exception as exc:
            if ignore_unique_violation and _is_unique_violation(exc):
                continue
            raise


def publish_trj_upload_form(
    *,
    form: TrjUploadForm,
    pubsub: Any,
    trans_id: uuid.UUID | None = None,
    created_by: str | None = None,
    wait_for_ack: bool = False,
    loc_id: uuid.UUID | None = None,
    loc_ids_by_zone: dict[int, uuid.UUID | None] | None = None,
    parent_trans_id: uuid.UUID | None = None,
    proj_id: uuid.UUID | None = None,
    project_code: str | None = None,
    vehicle_type_ids: dict[str, uuid.UUID] | None = None,
) -> dict[str, Any]:
    if not form.validation_status:
        raise ValueError("TrjUploadForm is invalid and cannot be published")

    resolved_trans_id = trans_id or uuid.uuid4()
    resolved_created_by = (
        normalize_created_by(created_by)
        or normalize_created_by(form.created_by)
        or "trj_converter"
    )

    payload: dict[str, Any] = {
        "status": "downloaded",
        "file_size_bytes": form.file_size_bytes,
        "trajectory_count": len(form.parsed_rows),
        "file_hash": form.file_hash,
        "detected_format": form.detected_format,
    }
    if project_code:
        payload["project_code"] = project_code
        payload["project_name"] = project_code

    header = DimJobTransCopy(
        trans_id=resolved_trans_id,
        parent_trans_id=parent_trans_id,
        trans_type="source_file",
        proj_id=proj_id,
        source="trj",
        capture_date=_parse_start_datetime_from_object_name(form.filename),
        file_name=form.filename,
        parsing_method="trj_upload_form_v1",
        parse_date=datetime.now(timezone.utc),
        payload=payload,
        created_by=resolved_created_by,
    )

    staging_records = map_trj_parsed_rows(
        form.parsed_rows,
        loc_id=loc_id,
        loc_ids_by_zone=loc_ids_by_zone,
        vehicle_type_ids=vehicle_type_ids,
    )
    _normalize_trj_staging(staging_records)
    parent_records, child_records = materialize_upload_batch(
        staging_records,
        trans_id=resolved_trans_id,
        created_by=resolved_created_by,
    )

    # dim_job_trans must land before Rust COPY (separate DB connection).
    # Header ack is always required now (wait_for_ack kept for call-site compat).
    _ = wait_for_ack
    try:
        header_future = pubsub.publish(header, block=False, with_ack=True)
    except Exception as exc:
        if not _is_unique_violation(exc):
            raise
        header_future = None
    _wait_for_ack(header_future, ignore_unique_violation=True)

    rust_row_copy.rust_row_copy(parents=parent_records, children=child_records)

    return {
        "trans_id": str(resolved_trans_id),
        "header_rows": 1,
        "job_rows": len(parent_records),
        "object_rows": len(child_records),
    }
