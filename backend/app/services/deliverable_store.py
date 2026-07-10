"""Persist final deliverable uploads to tbl_deliverable / cfg_deliverable_config."""

from __future__ import annotations

import hashlib
import uuid
from datetime import datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.deliverable.deliverable_parse import parse_deliverable_file
from app.deliverable.deliverable_row_capture import capture_appendix_rows
from app.models.db import (
    CfgDeliverableConfig,
    DimDelivBinType,
    DimDelivDirection,
    DimDelivIntervalType,
    DimDelivType,
    DimProjDate,
    TblDeliverable,
)
from app.services import job_trans_store
from app.services.db_schema_migrate import schema_name, seed_deliverable_dimensions_for_request
from app.services.deliverable_bin_type import (
    ensure_bin_type_id,
    register_bins_from_parse_summary,
    resolve_deliv_bin,
)
from app.services.project_identity import parse_project_code


def _parse_optional_dim_id(value: str | None, *, field_label: str) -> int | None:
    if value is None or not str(value).strip():
        return None
    try:
        parsed = int(str(value).strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid {field_label}.") from exc
    if parsed <= 0:
        raise HTTPException(status_code=400, detail=f"Invalid {field_label}.")
    return parsed


def _file_sha256_hex(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest().lower()


def _compact_appendix_parse_summary(parse_summary: dict[str, Any] | None) -> dict[str, Any]:
    """Keep parse metadata in appendix_json without duplicating raw row capture."""
    if not isinstance(parse_summary, dict):
        return {}
    compact = dict(parse_summary)
    if "rows" in compact:
        compact.pop("rows", None)
        compact.pop("rows_truncated", None)
        compact["rows_omitted"] = True
        compact["rows_source"] = "appendix_json.rows"
        compact["rows_omitted_reason"] = (
            "Row-level parse details are omitted because raw source rows are stored in appendix_json.rows."
        )
    return compact


def _existing_hash_count(db: Session, file_hash_sha256: str) -> int:
    normalized = str(file_hash_sha256 or "").strip().lower()
    if not normalized:
        return 0
    return int(
        db.scalar(
            text(
                """
                SELECT COUNT(*)
                FROM tbl_deliverable
                WHERE LOWER(COALESCE(appendix_json->>'file_hash_sha256', '')) = :file_hash
                """
            ),
            {"file_hash": normalized},
        )
        or 0
    )


def check_deliverable_hashes(
    db: Session,
    *,
    items: list[dict[str, str]],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for item in items:
        name = str(item.get("uploaded_filename") or "").strip()
        file_hash_sha256 = str(item.get("file_hash_sha256") or "").strip().lower()
        if not name:
            results.append(
                {
                    "uploaded_filename": "",
                    "ok": False,
                    "error": "Missing filename.",
                }
            )
            continue
        if not file_hash_sha256:
            results.append(
                {
                    "ok": True,
                    "uploaded_filename": name,
                    "file_hash_sha256": "",
                    "existing_count": 0,
                    "is_previously_uploaded": False,
                }
            )
            continue

        existing_count = _existing_hash_count(db, file_hash_sha256)
        results.append(
            {
                "ok": True,
                "uploaded_filename": name,
                "file_hash_sha256": file_hash_sha256,
                "existing_count": existing_count,
                "is_previously_uploaded": existing_count > 0,
            }
        )

    return results


def check_deliverable_duplicates(
    db: Session,
    *,
    files: list[tuple[str, bytes]],
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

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

        file_hash_sha256 = _file_sha256_hex(payload)
        existing_count = _existing_hash_count(db, file_hash_sha256)
        results.append(
            {
                "ok": True,
                "uploaded_filename": name,
                "size_bytes": len(payload),
                "file_hash_sha256": file_hash_sha256,
                "existing_count": existing_count,
                "is_previously_uploaded": existing_count > 0,
            }
        )

    return results


def ensure_deliverable_dimensions_ready(db: Session) -> None:
    """Seed dim_deliv_* lookup tables and refresh the ORM session."""
    seed_deliverable_dimensions_for_request(db.connection(), schema=schema_name())
    db.expire_all()


def ensure_interval_type_id(db: Session, name: str | None) -> int | None:
    if not name or not str(name).strip():
        return None
    ensure_deliverable_dimensions_ready(db)
    existing = _lookup_interval_type_id(db, name)
    if existing is not None:
        return existing
    row = DimDelivIntervalType(interval_type_name=str(name).strip())
    db.add(row)
    db.flush()
    return row.interval_type_id


def ensure_direction_id(db: Session, name: str | None) -> int | None:
    if not name or not str(name).strip():
        return None
    ensure_deliverable_dimensions_ready(db)
    existing = _lookup_direction_id(db, name)
    if existing is not None:
        return existing
    row = DimDelivDirection(
        direction_name=str(name).strip(),
        description="Auto-registered from deliverable parse",
    )
    db.add(row)
    db.flush()
    return row.direction_id


def _resolve_deliv_type_id(
    db: Session,
    *,
    selected_id: int | None,
    inferred_name: str,
) -> int:
    ensure_deliverable_dimensions_ready(db)
    if selected_id is not None:
        row = db.get(DimDelivType, selected_id)
        if row:
            return row.deliv_type_id
    return _lookup_deliv_type_id(db, inferred_name)


def _resolve_interval_type_id(
    db: Session,
    *,
    selected_id: int | None,
    inferred_name: str | None,
) -> int | None:
    ensure_deliverable_dimensions_ready(db)
    if selected_id is not None:
        row = db.get(DimDelivIntervalType, selected_id)
        if row:
            return row.interval_type_id
    if inferred_name:
        return ensure_interval_type_id(db, inferred_name)
    return None


def _resolve_direction_id(
    db: Session,
    *,
    selected_id: int | None,
    inferred_name: str | None,
) -> int | None:
    ensure_deliverable_dimensions_ready(db)
    if selected_id is not None:
        row = db.get(DimDelivDirection, selected_id)
        if row:
            return row.direction_id
    if inferred_name:
        return ensure_direction_id(db, inferred_name)
    return None


def _resolve_bin_type_id(
    db: Session,
    *,
    selected_id: int | None,
    inferred_category: str | None,
    inferred_name: str | None,
) -> int | None:
    ensure_deliverable_dimensions_ready(db)
    if selected_id is not None:
        row = db.get(DimDelivBinType, selected_id)
        if row:
            return row.bin_type_id
    return _lookup_bin_type_id(db, inferred_category, inferred_name)


def get_deliverable_dimensions(db: Session) -> dict[str, list[dict[str, Any]]]:
    ensure_deliverable_dimensions_ready(db)

    deliv_types = db.scalars(select(DimDelivType).order_by(DimDelivType.deliv_type_name)).all()
    interval_types = db.scalars(
        select(DimDelivIntervalType).order_by(DimDelivIntervalType.interval_type_name)
    ).all()
    directions = db.scalars(select(DimDelivDirection).order_by(DimDelivDirection.direction_name)).all()
    bin_types = db.scalars(
        select(DimDelivBinType).order_by(DimDelivBinType.bin_category, DimDelivBinType.bin_name)
    ).all()

    return {
        "deliv_types": [
            {
                "deliv_type_id": row.deliv_type_id,
                "deliv_type_name": row.deliv_type_name,
                "description": row.description,
            }
            for row in deliv_types
        ],
        "interval_types": [
            {
                "interval_type_id": row.interval_type_id,
                "interval_type_name": row.interval_type_name,
            }
            for row in interval_types
        ],
        "directions": [
            {
                "direction_id": row.direction_id,
                "direction_name": row.direction_name,
                "description": row.description,
            }
            for row in directions
        ],
        "bin_types": [
            {
                "bin_type_id": row.bin_type_id,
                "bin_category": row.bin_category,
                "bin_name": row.bin_name,
                "description": row.description,
            }
            for row in bin_types
        ],
    }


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


def infer_deliverable_dimensions(
    db: Session,
    *,
    filename: str,
    payload: bytes,
    project_code: str | None = None,
) -> dict[str, Any]:
    ensure_deliverable_dimensions_ready(db)
    file_hash_sha256 = _file_sha256_hex(payload)
    existing_count = _existing_hash_count(db, file_hash_sha256)
    parsed = parse_deliverable_file(
        filename=filename,
        payload=payload,
        project_code_hint=project_code,
    )
    register_bins_from_parse_summary(db.connection(), parsed.parse_summary)
    bin_category, bin_name = resolve_deliv_bin(parsed, filename=filename)
    bin_type_id = _lookup_bin_type_id(db, bin_category, bin_name)
    deliv_type_id = _lookup_deliv_type_id(db, parsed.deliv_type_name)
    interval_type_name = (parsed.parse_summary or {}).get("interval_type_name")
    interval_type_id = ensure_interval_type_id(db, interval_type_name)
    direction_name = _resolve_direction_name(parsed)
    direction_id = ensure_direction_id(db, direction_name)

    return {
        "deliv_type_id": deliv_type_id,
        "deliv_type_name": parsed.deliv_type_name,
        "interval_type_id": interval_type_id,
        "interval_type_name": interval_type_name,
        "bin_type_id": bin_type_id,
        "bin_type_label": f"{bin_category} / {bin_name}" if bin_category and bin_name else None,
        "direction_id": direction_id,
        "direction_name": direction_name,
        "parsed_format": (parsed.parse_summary or {}).get("format"),
        "location_index": parsed.location_index,
        "movement_count": (parsed.direction_json or {}).get("movement_count"),
        "file_hash_sha256": file_hash_sha256,
        "existing_count": existing_count,
        "is_previously_uploaded": existing_count > 0,
    }


def detect_deliverable_files(
    db: Session,
    *,
    project_code: str | None,
    files: list[tuple[str, bytes]],
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    ensure_deliverable_dimensions_ready(db)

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
            inferred = infer_deliverable_dimensions(
                db,
                filename=name,
                payload=payload,
                project_code=project_code,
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

        results.append(
            {
                "ok": True,
                "uploaded_filename": name,
                "size_bytes": len(payload),
                **inferred,
            }
        )

    return results


def _override_has_value(override: dict[str, str], key: str) -> bool:
    return bool(str(override.get(key) or "").strip())


def _resolve_file_dimension_overrides(
    db: Session,
    *,
    parsed,
    filename: str,
    override: dict[str, str] | None,
    batch_deliv_type_id: int | None,
    batch_interval_type_id: int | None,
    batch_bin_type_id: int | None,
    batch_direction_id: int | None,
) -> tuple[int, int | None, int | None, int | None]:
    override = override or {}

    deliv_raw = override.get("deliv_type_id")
    interval_raw = override.get("interval_type_id")
    bin_raw = override.get("bin_type_id")
    direction_raw = override.get("direction_id")

    has_per_file = any(key in override for key in ("deliv_type_id", "interval_type_id", "bin_type_id", "direction_id"))

    interval_type_name = (parsed.parse_summary or {}).get("interval_type_name")
    direction_name = _resolve_direction_name(parsed)
    register_bins_from_parse_summary(db.connection(), parsed.parse_summary)
    bin_category, bin_name = resolve_deliv_bin(parsed, filename=filename)

    if has_per_file:
        selected_deliv_type_id = (
            _parse_optional_dim_id(deliv_raw, field_label="deliverable type id")
            if _override_has_value(override, "deliv_type_id")
            else None
        )
        selected_interval_type_id = (
            _parse_optional_dim_id(interval_raw, field_label="interval type id")
            if _override_has_value(override, "interval_type_id")
            else None
        )
        selected_bin_type_id = (
            _parse_optional_dim_id(bin_raw, field_label="bin type id")
            if _override_has_value(override, "bin_type_id")
            else None
        )
        selected_direction_id = (
            _parse_optional_dim_id(direction_raw, field_label="direction id")
            if _override_has_value(override, "direction_id")
            else None
        )
        interval_explicit_na = not _override_has_value(override, "interval_type_id")
        bin_explicit_na = not _override_has_value(override, "bin_type_id")
        direction_explicit_na = not _override_has_value(override, "direction_id")
    else:
        selected_deliv_type_id = batch_deliv_type_id
        selected_interval_type_id = batch_interval_type_id
        selected_bin_type_id = batch_bin_type_id
        selected_direction_id = batch_direction_id
        interval_explicit_na = batch_interval_type_id is None
        bin_explicit_na = batch_bin_type_id is None
        direction_explicit_na = batch_direction_id is None

    resolved_deliv_type_id = _resolve_deliv_type_id(
        db,
        selected_id=selected_deliv_type_id,
        inferred_name=parsed.deliv_type_name,
    )
    resolved_interval_type_id = (
        None
        if interval_explicit_na and selected_interval_type_id is None
        else _resolve_interval_type_id(
            db,
            selected_id=selected_interval_type_id,
            inferred_name=interval_type_name,
        )
    )
    resolved_direction_id = (
        None
        if direction_explicit_na and selected_direction_id is None
        else _resolve_direction_id(
            db,
            selected_id=selected_direction_id,
            inferred_name=direction_name,
        )
    )
    resolved_bin_type_id = (
        None
        if bin_explicit_na and selected_bin_type_id is None
        else _resolve_bin_type_id(
            db,
            selected_id=selected_bin_type_id,
            inferred_category=bin_category,
            inferred_name=bin_name,
        )
    )

    return resolved_deliv_type_id, resolved_interval_type_id, resolved_bin_type_id, resolved_direction_id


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
    deliv_type_id: str | None = None,
    interval_type_id: str | None = None,
    bin_type_id: str | None = None,
    direction_id: str | None = None,
    file_dimension_overrides: list[dict[str, str]] | None = None,
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    ensure_deliverable_dimensions_ready(db)

    batch_deliv_type_id = _parse_optional_dim_id(deliv_type_id, field_label="deliverable type id")
    batch_interval_type_id = _parse_optional_dim_id(interval_type_id, field_label="interval type id")
    batch_bin_type_id = _parse_optional_dim_id(bin_type_id, field_label="bin type id")
    batch_direction_id = _parse_optional_dim_id(direction_id, field_label="direction id")

    results: list[dict[str, Any]] = []
    for index, (filename, payload) in enumerate(files):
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

        per_file_override = (
            file_dimension_overrides[index]
            if file_dimension_overrides and index < len(file_dimension_overrides)
            else None
        )
        (
            resolved_deliv_type_id,
            resolved_interval_type_id,
            resolved_bin_type_id,
            resolved_direction_id,
        ) = _resolve_file_dimension_overrides(
            db,
            parsed=parsed,
            filename=name,
            override=per_file_override,
            batch_deliv_type_id=batch_deliv_type_id,
            batch_interval_type_id=batch_interval_type_id,
            batch_bin_type_id=batch_bin_type_id,
            batch_direction_id=batch_direction_id,
        )
        file_hash_sha256 = _file_sha256_hex(payload)
        row_capture = capture_appendix_rows(filename=name, payload=payload)

        appendix_json = {
            "file_hash_sha256": file_hash_sha256,
            "size_bytes": len(payload),
            "uploaded_by": created_by,
            "request_id": request_id,
            "location_index": parsed.location_index,
            "parse": _compact_appendix_parse_summary(parsed.parse_summary),
            "row_standard": {
                "version": 2,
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
            deliv_type_id=resolved_deliv_type_id,
            interval=parsed.interval,
            interval_type_id=resolved_interval_type_id,
            bin_type_id=resolved_bin_type_id,
            direction_id=resolved_direction_id,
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
