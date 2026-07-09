"""DB session tracking for multi-message JSON export chunks."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.db.json_export_chunk_session import JsonExportChunkReceipt, JsonExportChunkSession


@dataclass(frozen=True)
class ChunkSessionState:
    session_id: uuid.UUID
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


def _to_state(row: JsonExportChunkSession) -> ChunkSessionState:
    return ChunkSessionState(
        session_id=row.session_id,
        external_transaction_id=row.external_transaction_id,
        trans_id=row.trans_id,
        total_chunks=row.total_chunks,
        trajectories_received=row.trajectories_received,
        chunks_received=row.chunks_received,
        header_created=row.header_created,
        status=row.status,
        proj_id=row.proj_id,
        loc_id=row.loc_id,
        project_code=row.project_code,
        location_index=row.location_index,
        object_name=row.object_name,
    )


def load_chunk_session(session: Session, *, external_transaction_id: str) -> ChunkSessionState | None:
    row = session.scalars(
        select(JsonExportChunkSession).where(
            JsonExportChunkSession.external_transaction_id == external_transaction_id.strip()
        )
    ).first()
    return _to_state(row) if row else None


def is_chunk_already_received(
    session: Session,
    *,
    external_transaction_id: str,
    chunk_index: int,
) -> bool:
    row = session.scalars(
        select(JsonExportChunkReceipt.receipt_id).where(
            JsonExportChunkReceipt.external_transaction_id == external_transaction_id.strip(),
            JsonExportChunkReceipt.chunk_index == chunk_index,
        )
    ).first()
    return row is not None


def create_chunk_session(
    session: Session,
    *,
    external_transaction_id: str,
    trans_id: uuid.UUID,
    total_chunks: int,
    project_code: str,
    location_index: str,
    proj_id: uuid.UUID | None,
    loc_id: uuid.UUID | None,
    object_name: str,
    created_by: str,
) -> ChunkSessionState:
    row = JsonExportChunkSession(
        external_transaction_id=external_transaction_id.strip(),
        trans_id=trans_id,
        total_chunks=total_chunks,
        project_code=project_code,
        location_index=location_index,
        proj_id=proj_id,
        loc_id=loc_id,
        object_name=object_name,
        created_by=created_by,
        status="open",
    )
    session.add(row)
    session.flush()
    return _to_state(row)


def record_chunk_receipt(
    session: Session,
    *,
    chunk_session: ChunkSessionState,
    chunk_index: int,
    trajectories_ingested: int,
) -> ChunkSessionState:
    session.add(
        JsonExportChunkReceipt(
            session_id=chunk_session.session_id,
            external_transaction_id=chunk_session.external_transaction_id,
            chunk_index=chunk_index,
            trajectories_ingested=trajectories_ingested,
        )
    )
    row = session.get(JsonExportChunkSession, chunk_session.session_id)
    if row is None:
        raise RuntimeError(f"Chunk session missing: {chunk_session.session_id}")

    row.trajectories_received = int(row.trajectories_received or 0) + trajectories_ingested
    row.chunks_received = int(row.chunks_received or 0) + 1
    row.modified_at = datetime.now(timezone.utc)
    if row.chunks_received >= row.total_chunks:
        row.status = "complete"
        row.completed_at = row.modified_at
    session.flush()
    return _to_state(row)


def mark_chunk_header_created(session: Session, *, session_id: uuid.UUID) -> None:
    row = session.get(JsonExportChunkSession, session_id)
    if row is None:
        raise RuntimeError(f"Chunk session missing: {session_id}")
    row.header_created = True
    row.modified_at = datetime.now(timezone.utc)
    session.flush()
