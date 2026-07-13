"""Chunk assembly state using existing dim_job_trans + tbl_job_trans only."""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session


@dataclass(frozen=True)
class ChunkSessionState:
    external_transaction_id: str
    trans_id: uuid.UUID
    total_chunks: int
    trajectories_received: int
    chunks_received: int
    header_created: bool
    status: str
    proj_id: uuid.UUID | None
    loc_id: uuid.UUID | None
    project_code: str | None
    location_index: str | None
    object_name: str | None


def resolve_trans_id(external_transaction_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(external_transaction_id).strip())
    except ValueError:
        return uuid.uuid4()


def _parse_payload(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return dict(raw)
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _received_chunks(payload: dict[str, Any]) -> list[int]:
    raw = payload.get("received_chunks") or []
    if not isinstance(raw, list):
        return []
    out: list[int] = []
    for item in raw:
        try:
            out.append(int(item))
        except (TypeError, ValueError):
            continue
    return out


def _load_header_row(session: Session, *, trans_id: uuid.UUID) -> dict[str, Any] | None:
    row = session.execute(
        text(
            """
            SELECT trans_id, proj_id, payload, file_name
            FROM dim_job_trans
            WHERE trans_id = :trans_id
              AND source = 'external_json_export'
            LIMIT 1
            """
        ),
        {"trans_id": trans_id},
    ).mappings().first()
    return dict(row) if row else None


def count_trajectories(session: Session, *, trans_id: uuid.UUID) -> int:
    value = session.execute(
        text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_id = :trans_id"),
        {"trans_id": trans_id},
    ).scalar()
    return int(value or 0)


def load_loc_id_for_trans(session: Session, *, trans_id: uuid.UUID) -> uuid.UUID | None:
    row = session.execute(
        text(
            """
            SELECT loc_id
            FROM tbl_job_trans
            WHERE trans_id = :trans_id
              AND loc_id IS NOT NULL
            ORDER BY trajectory_index NULLS LAST, created_at
            LIMIT 1
            """
        ),
        {"trans_id": trans_id},
    ).scalar()
    return row if row is None else uuid.UUID(str(row))


def load_chunk_session(session: Session, *, external_transaction_id: str) -> ChunkSessionState | None:
    trans_id = resolve_trans_id(external_transaction_id)
    row = _load_header_row(session, trans_id=trans_id)
    if row is None:
        return None

    payload = _parse_payload(row.get("payload"))
    received = _received_chunks(payload)
    total_chunks = int(payload.get("total_chunks") or 0)
    trajectories_received = count_trajectories(session, trans_id=trans_id)
    status = str(payload.get("chunk_ingest_status") or ("complete" if total_chunks and len(received) >= total_chunks else "open"))

    return ChunkSessionState(
        external_transaction_id=external_transaction_id.strip(),
        trans_id=trans_id,
        total_chunks=total_chunks,
        trajectories_received=trajectories_received,
        chunks_received=len(received),
        header_created=True,
        status=status,
        proj_id=row.get("proj_id"),
        loc_id=load_loc_id_for_trans(session, trans_id=trans_id),
        project_code=str(payload.get("project_code") or "").strip() or None,
        location_index=str(payload.get("location_id") or "").strip() or None,
        object_name=row.get("file_name"),
    )


def is_chunk_already_received(
    session: Session,
    *,
    external_transaction_id: str,
    chunk_index: int,
) -> bool:
    trans_id = resolve_trans_id(external_transaction_id)
    row = _load_header_row(session, trans_id=trans_id)
    if row is None:
        return False
    payload = _parse_payload(row.get("payload"))
    return int(chunk_index) in _received_chunks(payload)


def chunk_header_payload_fields(
    *,
    external_transaction_id: str,
    total_chunks: int,
    project_code: str,
    location_index: str,
) -> dict[str, Any]:
    return {
        "external_transaction_id": external_transaction_id.strip(),
        "total_chunks": int(total_chunks),
        "received_chunks": [],
        "chunk_ingest_status": "open",
        "project_code": project_code,
        "location_id": location_index,
    }


def record_chunk_receipt(
    session: Session,
    *,
    trans_id: uuid.UUID,
    chunk_index: int,
    trajectories_ingested: int,
    total_chunks: int,
) -> ChunkSessionState:
    row = _load_header_row(session, trans_id=trans_id)
    if row is None:
        raise RuntimeError(f"dim_job_trans header missing for trans_id={trans_id}")

    payload = _parse_payload(row.get("payload"))
    received = _received_chunks(payload)
    if int(chunk_index) not in received:
        received.append(int(chunk_index))
        received.sort()
    payload["received_chunks"] = received
    payload["total_chunks"] = int(total_chunks)
    payload["trajectory_count"] = count_trajectories(session, trans_id=trans_id)
    if len(received) >= int(total_chunks):
        payload["chunk_ingest_status"] = "complete"
    else:
        payload["chunk_ingest_status"] = "open"
    payload["chunk_last_received_at"] = datetime.now(timezone.utc).isoformat()

    session.execute(
        text(
            """
            UPDATE dim_job_trans
            SET payload = CAST(:payload AS jsonb),
                modified_at = NOW()
            WHERE trans_id = :trans_id
              AND source = 'external_json_export'
            """
        ),
        {"trans_id": trans_id, "payload": json.dumps(payload, default=str)},
    )
    session.flush()

    external_transaction_id = str(payload.get("external_transaction_id") or trans_id)
    state = load_chunk_session(session, external_transaction_id=external_transaction_id)
    if state is None:
        raise RuntimeError(f"Chunk session missing after receipt update: {trans_id}")
    return state
