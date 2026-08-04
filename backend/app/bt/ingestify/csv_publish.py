"""Publish BT CSV plot fact rows via Rust binary COPY (sole write path)."""
from __future__ import annotations

import json
import uuid
from typing import Any

from app.services import rust_row_copy
from app.services.job_trans_store import _ensure_bt_row_ids
from app.trj.ingestify.copy_models import TblJobTransCopy, TblTransObject


def _as_uuid(value: Any) -> uuid.UUID | None:
    if value is None or value == "":
        return None
    if isinstance(value, uuid.UUID):
        return value
    return uuid.UUID(str(value))


def _payload_value(value: Any) -> Any:
    """Same coercion InsertPubSub/asyncpg used: JSON strings → dict for TEXT dump."""
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            return value
    return value


def bt_mappings_to_copy_models(
    batch: list[dict[str, Any]],
) -> tuple[list[TblJobTransCopy], list[TblTransObject]]:
    _ensure_bt_row_ids(batch)
    parents: list[TblJobTransCopy] = []
    children: list[TblTransObject] = []
    for row in batch:
        job_id = _as_uuid(row["id"])
        if job_id is None:
            raise ValueError("BT mapping row missing job id")
        parent = TblJobTransCopy(
            trans_id=_as_uuid(row["trans_id"]),
            job_txn_id=job_id,
            loc_id=_as_uuid(row.get("loc_id")),
            sequence_index=row.get("seq_idx"),
            start_frame=row.get("start_frame"),
            end_frame=row.get("end_frame"),
            interval_start=row.get("interval_start"),
            payload=_payload_value(row.get("payload")),
            created_by=row.get("created_by"),
        )
        child = TblTransObject(
            job_txn_id=job_id,
            entry_name=row.get("entry_name"),
            exit_name=row.get("exit_name"),
            movement=row.get("movement"),
            types=row.get("types"),
            count_value=row.get("count_value"),
            vehicle_type_id=_as_uuid(row.get("vehicle_type_id")),
        )
        parents.append(parent)
        children.append(child)
    return parents, children


def publish_bt_csv_batch(_pubsub: Any, batch: list[dict[str, Any]]) -> int:
    """Write BT fact rows via Rust. `_pubsub` kept for call-site compatibility."""
    if not batch:
        return 0
    parents, children = bt_mappings_to_copy_models(batch)
    return rust_row_copy.rust_row_copy(parents=parents, children=children)
