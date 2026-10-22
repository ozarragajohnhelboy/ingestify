"""Map other-team JSON export documents to ingestify COPY models."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from app.gcs_events.json_export.models import ExternalExportDocument, parse_datetime
from app.trj.ingestify.copy_models import DimJobTransCopy, TblJobTransCopy, TblTransObject
from app.trj.trj_parse import _movement


def build_header_copy(
    document: ExternalExportDocument,
    *,
    trans_id: uuid.UUID,
    proj_id: uuid.UUID | None,
    object_name: str,
    created_by: str,
    content_sha256: str | None = None,
) -> DimJobTransCopy:
    tx = document.transaction
    payload: dict[str, Any] = {
        "status": tx.status or "downloaded",
        "export_type": tx.export_type,
        "export_version": tx.export_version,
        "instance_id": tx.instance_id,
        "trajectory_count": len(document.trajectories),
        "chunk_count": len(document.chunks) or tx.chunk_count,
        "project_code": tx.project_id,
        "project_name": tx.project_id,
        "location_id": tx.location_id,
        "storage_path": tx.storage_path,
        "survey_start": tx.survey_start,
        "survey_end": tx.survey_end,
        "duration_hours": tx.duration_hours,
        "received_at": tx.received_at,
        "source_service_account_email": tx.source_service_account_email,
        "chunks": [chunk.model_dump() for chunk in document.chunks],
    }
    if content_sha256:
        payload["file_hash"] = content_sha256
        payload["payload_sha256"] = content_sha256

    return DimJobTransCopy(
        trans_id=trans_id,
        parent_trans_id=None,
        trans_type="source_file",
        proj_id=proj_id,
        source="external_json_export",
        capture_date=parse_datetime(tx.survey_start) or parse_datetime(tx.created_at),
        file_name=object_name,
        parsing_method="external_json_export_v1",
        parse_date=datetime.now(timezone.utc),
        payload=payload,
        created_by=created_by,
    )


def build_job_and_object_copies(
    document: ExternalExportDocument,
    *,
    trans_id: uuid.UUID,
    loc_id: uuid.UUID | None,
    created_by: str,
    trajectory_index_start: int = 1,
) -> tuple[list[TblJobTransCopy], list[TblTransObject]]:
    parents: list[TblJobTransCopy] = []
    children: list[TblTransObject] = []

    for offset, trajectory in enumerate(document.trajectories):
        index = trajectory_index_start + offset
        entry_name = (trajectory.entry_code or "").strip().upper() or None
        exit_name = (trajectory.exit_code or "").strip().upper() or None
        movement = _movement(entry_name, exit_name)
        child = TblTransObject(
            entry_name=entry_name,
            exit_name=exit_name,
            movement=movement,
            types=(trajectory.class_code or "").strip() or None,
            speed=trajectory.speed,
            count_value=1,
        )
        parent_payload = {
            "trajectory_id": trajectory.trajectory_id,
            "exit_time": trajectory.exit_time,
            "chunk_index": (
                trajectory.chunk_index if trajectory.chunk_index is not None else 0
            ),
            "external_transaction_id": trajectory.transaction_id,
        }
        parent = TblJobTransCopy.build(
            trans_id=trans_id,
            loc_id=loc_id,
            trajectory_index=index,
            sequence_index=0,
            interval_start=parse_datetime(trajectory.entry_time),
            payload=json.dumps(parent_payload, default=str),
            created_by=created_by,
            trans_objects=[child],
        )
        parents.append(parent)
        children.extend(parent.trans_objects)

    return parents, children
