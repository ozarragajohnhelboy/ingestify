"""Persist final deliverable uploads to tbl_deliverable / cfg_deliverable_config."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deliverable.deliverable_parse import parse_deliverable_file
from app.deliverable.deliverable_row_capture import capture_appendix_rows
from app.models.db import (
    CfgDeliverableConfig,
    DimDelivDirection,
    DimDelivIntervalType,
    DimDelivType,
    DimProjDate,
    TblDeliverable,
)
from app.services import job_trans_store
from app.services.db_schema_migrate import schema_name, seed_deliverable_dimensions
from app.services.deliverable_bin_type import (
    ensure_bin_type_id,
    register_bins_from_parse_summary,
    resolve_deliv_bin,
)
from app.services.project_identity import parse_project_code


def _lookup_deliv_type_id(db: Session, name: str) -> int:
    row = db.scalars(select(DimDelivType).where(DimDelivType.deliv_type_name == name)).first()
    if row:
        return row.deliv_type_id
    fallback = db.scalars(
        select(DimDelivType).where(DimDelivType.deliv_type_name == "Other Final Deliverable")
    ).first()
    if fallback:
        return fallback.deliv_type_id
    raise HTTPException(status_code=500, detail=f"Deliverable type not seeded: {name}")


def _lookup_interval_type_id(db: Session, name: str | None) -> int | None:
    if not name:
        return None
    row = db.scalars(
        select(DimDelivIntervalType).where(DimDelivIntervalType.interval_type_name == name)
    ).first()
    return row.interval_type_id if row else None


def _resolve_direction_name(parsed) -> str | None:
    if parsed.direction_name:
        return parsed.direction_name
    layout = (parsed.direction_json or {}).get("intersection_layout")
    if layout:
        return str(layout)
    layout = (parsed.parse_summary or {}).get("intersection_layout")
    if layout:
        return str(layout)
    return None


def _lookup_direction_id(db: Session, name: str | None) -> int | None:
    if not name:
        return None
    row = db.scalars(select(DimDelivDirection).where(DimDelivDirection.direction_name == name)).first()
    return row.direction_id if row else None


def _lookup_bin_type_id(db: Session, category: str | None, name: str | None) -> int | None:
    return ensure_bin_type_id(db, category, name)


def _ensure_proj_date_id(
    db: Session,
    *,
    proj_id: uuid.UUID,
    study_date: datetime | None,
) -> uuid.UUID:
    if study_date is not None:
        existing = db.scalars(
            select(DimProjDate)
            .where(
                DimProjDate.proj_id == proj_id,
                DimProjDate.date_type == "Study Date",
                DimProjDate.date_value == study_date,
            )
        ).first()
        if existing:
            return existing.proj_date_id

        created = DimProjDate(
            proj_id=proj_id,
            date_type="Study Date",
            date_value=study_date,
        )
        db.add(created)
        db.flush()
        return created.proj_date_id

    existing = db.scalars(
        select(DimProjDate)
        .where(DimProjDate.proj_id == proj_id)
        .order_by(DimProjDate.date_value.desc().nullslast(), DimProjDate.date_type)
    ).first()
    if existing:
        return existing.proj_date_id

    created = DimProjDate(
        proj_id=proj_id,
        date_type="Study Date",
        date_value=None,
    )
    db.add(created)
    db.flush()
    return created.proj_date_id


def plot_deliverable_files(
    db: Session,
    *,
    project_code: str | None,
    files: list[tuple[str, bytes]],
    created_by: str | None,
    request_id: str,
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    seed_deliverable_dimensions(db.connection(), schema=schema_name())

    results: list[dict[str, Any]] = []
    for filename, payload in files:
        name = str(filename or "").strip()
        if not name:
            results.append(
                {
                    "uploaded_filename": "",
                    "size_bytes": len(payload),
                    "ok": False,
                    "error": "Missing filename.",
                }
            )
            continue

        try:
            parsed = parse_deliverable_file(
                filename=name,
                payload=payload,
                project_code_hint=project_code,
            )
        except Exception as exc:
            results.append(
                {
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
                    "ok": False,
                    "error": str(exc),
                }
            )
            continue

        code = parse_project_code(project_code or parsed.project_code or name)
        if not code:
            results.append(
                {
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
                    "ok": False,
                    "error": "Could not resolve project code from Project ID or filename.",
                }
            )
            continue

        project = job_trans_store.ensure_project(db, code, created_by=created_by)
        if not project:
            results.append(
                {
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
                    "ok": False,
                    "error": f"Could not resolve project for {code}.",
                }
            )
            continue

        proj_date_id = _ensure_proj_date_id(db, proj_id=project.proj_id, study_date=parsed.study_date)
        deliv_type_id = _lookup_deliv_type_id(db, parsed.deliv_type_name)
        interval_type_name = (parsed.parse_summary or {}).get("interval_type_name")
        interval_type_id = _lookup_interval_type_id(db, interval_type_name)
        direction_id = _lookup_direction_id(db, _resolve_direction_name(parsed))
        register_bins_from_parse_summary(db.connection(), parsed.parse_summary)
        bin_category, bin_name = resolve_deliv_bin(parsed, filename=name)
        bin_type_id = _lookup_bin_type_id(db, bin_category, bin_name)
        row_capture = capture_appendix_rows(filename=name, payload=payload)

        appendix_json = {
            "size_bytes": len(payload),
            "uploaded_by": created_by,
            "request_id": request_id,
            "location_index": parsed.location_index,
            "parse": parsed.parse_summary,
            "row_standard": {
                "version": 1,
                "description": "Universal source-row capture. Each row uses the same keys across deliverable types.",
                "schema": row_capture.get("row_schema"),
            },
            "row_capture": {
                "format": row_capture.get("format"),
                "row_count": row_capture.get("row_count"),
                "sheet_count": row_capture.get("sheet_count"),
                "sheets": row_capture.get("sheets"),
                "note": row_capture.get("note"),
            },
            "rows": row_capture.get("rows"),
            "direction": parsed.direction_json,
        }

        deliverable = TblDeliverable(
            proj_id=project.proj_id,
            proj_date_id=proj_date_id,
            deliv_type_id=deliv_type_id,
            interval=parsed.interval,
            interval_type_id=interval_type_id,
            bin_type_id=bin_type_id,
            direction_id=direction_id,
            direction_json=parsed.direction_json or None,
            uploaded_filename=name,
            appendix_json=appendix_json,
        )
        db.add(deliverable)
        db.flush()

        db.add(
            CfgDeliverableConfig(
                deliv_id=deliverable.deliv_id,
                config_name="parsed_upload",
                config_json={
                    "project_code": code,
                    "deliv_type_name": parsed.deliv_type_name,
                    "parsed_format": (parsed.parse_summary or {}).get("format"),
                    "request_id": request_id,
                },
            )
        )

        results.append(
            {
                "ok": True,
                "deliv_id": str(deliverable.deliv_id),
                "uploaded_filename": name,
                "size_bytes": len(payload),
                "project_code": code,
                "deliv_type_name": parsed.deliv_type_name,
                "parsed_format": (parsed.parse_summary or {}).get("format"),
                "location_index": parsed.location_index,
                "movement_count": (parsed.direction_json or {}).get("movement_count"),
            }
        )

    if not any(row.get("ok") for row in results):
        failed = [row for row in results if not row.get("ok")]
        message = failed[0].get("error") if failed else "No deliverable rows were saved."
        raise HTTPException(status_code=400, detail=message)

    db.commit()
    return results
