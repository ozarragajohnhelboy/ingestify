"""Publish BT CSV plot fact rows via Rust binary COPY (sole write path)."""
from __future__ import annotations

import asyncio
import json
import uuid
from typing import Any

from app import ingest_config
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


# One Rust COPY per slice so several ingest workers write at the same time.
_COPY_CHUNK_ROWS = 4000


def _parent_slices(
    parents: list[Any],
    children: list[Any],
    chunk_rows: int,
) -> list[tuple[list[Any], list[Any]]]:
    width = max(1, chunk_rows)
    if len(parents) == len(children):
        return [
            (parents[start : start + width], children[start : start + width])
            for start in range(0, len(parents), width)
        ]
    slices: list[tuple[list[Any], list[Any]]] = []
    for start in range(0, len(parents), width):
        parent_slice = parents[start : start + width]
        ids = {parent.job_txn_id for parent in parent_slice}
        slices.append((parent_slice, [child for child in children if child.job_txn_id in ids]))
    return slices


async def publish_bt_csv_batch_async(_pubsub: Any, batch: list[dict[str, Any]]) -> int:
    """COPY fact rows on the Rust pool. Large files fan out across workers."""
    if not batch:
        return 0
    parents, children = bt_mappings_to_copy_models(batch)
    slices = _parent_slices(parents, children, _COPY_CHUNK_ROWS)
    workers = max(1, int(ingest_config.RUST_INGEST_WORKERS))
    sem = asyncio.Semaphore(workers)

    async def _one(parent_slice: list[Any], child_slice: list[Any]) -> int:
        async with sem:
            return await rust_row_copy.rust_row_copy_async(parents=parent_slice, children=child_slice)

    counts = await asyncio.gather(*(_one(parent_slice, child_slice) for parent_slice, child_slice in slices))
    return sum(counts)


def publish_bt_csv_batch(_pubsub: Any, batch: list[dict[str, Any]]) -> int:
    """Write BT fact rows via Rust. `_pubsub` kept for call-site compatibility."""
    if not batch:
        return 0
    parents, children = bt_mappings_to_copy_models(batch)
    return rust_row_copy.rust_row_copy(parents=parents, children=children)
