"""Parse deliverable files via plugin pipeline → shared dim_job_trans + tbl_deliv_* facts."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.bt.bt_parse import parse_location_index
from app.count_data.lookups import ensure_deliv_loc_id, ensure_deliv_proj_id, normalize_location_index
from app.deliverable.deliverable_types import deliverable_type_catalog
from app.ingest.file_roles import classify_file_role, content_type_for, file_ext
from app.ingest.loaders.star_schema import DELIVERABLE_SOURCE
from app.ingest.pipeline import get_pipeline
from app.ingest.upload_safety import safe_upload_error
from app.ingest.workbook_images import (
    embedded_image_hash,
    extract_workbook_embedded_images,
    is_workbook_image_candidate,
)
from app.models.db import DelivAsset, DimJobTrans
from app.services.project_identity import parse_project_code

DELIVERABLE_TYPE_NAMES = tuple(item["deliv_type_name"] for item in deliverable_type_catalog())

# Structured count files must never be silently demoted to tbl_deliv_assets when
# parsing fails — that produced phantom asset rows with empty job_trans/object.
# Plain .txt may still fall back to asset storage (notes / unparsed text).
_STRUCTURED_PRIMARY_EXTS = frozenset({".xlsx", ".xls", ".xlsm", ".csv", ".tsv", ".prn"})


def _normalized_location_index(value: str | None) -> str | None:
    return normalize_location_index(value)


def _ensure_upload_scope(
    db: Session,
    *,
    project_code: str | None,
    location_index: str | None,
    created_by: str | None,
) -> tuple[uuid.UUID | None, uuid.UUID | None, str | None]:
    """Ensure dim_proj + dim_loc exist before parsing so location is always persisted."""
    resolved_location = _normalized_location_index(location_index)
    code = parse_project_code(project_code) if project_code else None
    if not code or not resolved_location:
        return None, None, resolved_location
    proj_id = ensure_deliv_proj_id(db, code, created_by=created_by)
    if not proj_id:
        return None, None, resolved_location
    loc_id = ensure_deliv_loc_id(db, proj_id=proj_id, location_index=resolved_location)
    return proj_id, loc_id, resolved_location


def _apply_upload_scope_to_row(
    row: dict[str, Any],
    *,
    scope_proj_id: uuid.UUID | None,
    scope_loc_id: uuid.UUID | None,
    resolved_location: str | None,
) -> dict[str, Any]:
    if resolved_location and not str(row.get("location_index") or "").strip():
        row["location_index"] = resolved_location
    if scope_proj_id and not row.get("project_id"):
        row["project_id"] = str(scope_proj_id)
    if scope_loc_id and not row.get("loc_id"):
        row["loc_id"] = str(scope_loc_id)
    return row


def _file_sha256_hex(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest().lower()


def _existing_hash_count(db: Session | None, file_hash_sha256: str) -> int:
    """Count prior deliverable uploads by payload.file_hash on shared dim_job_trans."""
    if db is None:
        return 0
    normalized = str(file_hash_sha256 or "").strip().lower()
    if not normalized:
        return 0
    try:
        return int(
            db.scalar(
                text(
                    """
                    SELECT COUNT(*) FROM dim_job_trans
                    WHERE source = :source
                      AND LOWER(COALESCE(payload->>'file_hash', payload->>'content_hash', '')) = :file_hash
                    """
                ),
                {"source": DELIVERABLE_SOURCE, "file_hash": normalized},
            )
            or 0
        )
    except Exception:
        # Detect must not hang/crash if the DB is slow or unavailable.
        try:
            db.rollback()
        except Exception:
            pass
        return 0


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
            results.append({"uploaded_filename": "", "ok": False, "error": "Missing filename."})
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
                {"uploaded_filename": "", "size_bytes": len(payload), "ok": False, "error": "Missing filename."}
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


def get_deliverable_dimensions(db: Session | None = None) -> dict[str, list[dict[str, Any]]]:
    """Return in-memory type labels for UI only — types are not stored in the DB."""
    del db  # dimensions are no longer backed by dim tables
    return {
        "deliv_types": deliverable_type_catalog(),
        "interval_types": [],
        "directions": [],
        "bin_types": [],
    }


def detect_deliverable_files(
    db: Session | None,
    *,
    project_code: str | None,
    files: list[tuple[str, bytes]],
) -> list[dict[str, Any]]:
    """Infer parser/type metadata for the upload queue. DB is optional (hash lookup only)."""
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    pipeline = get_pipeline(reload=False)
    results: list[dict[str, Any]] = []
    for filename, payload in files:
        name = str(filename or "").strip()
        if not name:
            results.append(
                {"uploaded_filename": "", "size_bytes": len(payload), "ok": False, "error": "Missing filename."}
            )
            continue
        file_hash = _file_sha256_hex(payload)
        # Skip DB during queue detect so a slow/unavailable DB cannot hang the UI.
        existing_count = _existing_hash_count(db, file_hash) if db is not None else 0
        role = classify_file_role(name)
        if role == "asset":
            results.append(
                {
                    "ok": True,
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
                    "file_role": "asset",
                    "deliv_type_name": "Project Asset",
                    "parsed_format": file_ext(name) or "asset",
                    "extractor_id": None,
                    "confidence": 1.0,
                    "file_hash_sha256": file_hash,
                    "existing_count": existing_count,
                    "is_previously_uploaded": existing_count > 0,
                    "project_code": parse_project_code(project_code or name),
                }
            )
            continue
        try:
            workbook = pipeline.read(name, payload)
            detected = pipeline.detect(workbook)
            if not detected.get("ok"):
                results.append(
                    {
                        "uploaded_filename": name,
                        "size_bytes": len(payload),
                        "ok": True,
                        "file_role": "asset",
                        "deliv_type_name": "Project Asset",
                        "parsed_format": file_ext(name) or "unknown",
                        "extractor_id": None,
                        "confidence": 0.0,
                        "detect_note": detected.get("error") or "No parser matched this file.",
                        "file_hash_sha256": file_hash,
                        "existing_count": existing_count,
                        "is_previously_uploaded": existing_count > 0,
                        "project_code": parse_project_code(project_code or name),
                    }
                )
                continue
            results.append(
                {
                    "ok": True,
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
                    "file_role": "primary",
                    "deliv_type_name": detected.get("deliv_type_name"),
                    "parsed_format": detected.get("parsed_format"),
                    "extractor_id": detected.get("extractor_id"),
                    "confidence": detected.get("confidence"),
                    "file_hash_sha256": file_hash,
                    "existing_count": existing_count,
                    "is_previously_uploaded": existing_count > 0,
                    "project_code": parse_project_code(project_code or name),
                }
            )
        except Exception as exc:
            results.append(
                {
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
                    "ok": False,
                    "file_role": "primary",
                    "deliv_type_name": None,
                    "parsed_format": file_ext(name) or "unknown",
                    "extractor_id": None,
                    "detect_note": safe_upload_error(exc),
                    "file_hash_sha256": file_hash,
                    "existing_count": existing_count,
                    "is_previously_uploaded": existing_count > 0,
                    "project_code": parse_project_code(project_code or name),
                    "error": safe_upload_error(exc),
                }
            )
    return results


def _stem_key(filename: str) -> str:
    stem = Path(filename or "").stem.lower()
    for token in ("alt_traffix", "traffix", "synchro", "pdf", "sketch"):
        stem = stem.replace(token, "")
    return "".join(ch for ch in stem if ch.isalnum())[:24]


def _pick_parent_ingest_id(
    *,
    filename: str,
    primary_results: list[dict[str, Any]],
    parent_trans_id: str | None,
) -> str | None:
    if parent_trans_id:
        return str(parent_trans_id)
    ok_primaries = [row for row in primary_results if row.get("ok") and row.get("ingest_id")]
    if not ok_primaries:
        return None
    key = _stem_key(filename)
    if key:
        for row in ok_primaries:
            if key and key in _stem_key(str(row.get("uploaded_filename") or "")):
                return str(row["ingest_id"])
    return str(ok_primaries[-1]["ingest_id"])


def register_supplemental_file(
    db: Session,
    *,
    parent_trans_id: str | uuid.UUID | None = None,
    project_code: str | None = None,
    filename: str,
    payload: bytes,
    created_by: str | None,
    asset_payload: dict[str, Any] | None = None,
    file_hash: str | None = None,
) -> dict[str, Any]:
    """Attach a pdf/jpg/png/kmz/… asset to a project (and, when known, a dim_job_trans row).

    Assets are always linked to a project (proj_id) so they can be tracked and
    retrieved even when uploaded standalone — i.e. with no primary tabular file
    in the same batch. When a primary upload's trans_id is known, it is linked too.
    """
    name = str(filename or "").strip()
    file_hash = str(file_hash or _file_sha256_hex(payload)).strip().lower()

    parent_id: uuid.UUID | None = None
    proj_id: uuid.UUID | None = None
    if parent_trans_id:
        try:
            parent_id = parent_trans_id if isinstance(parent_trans_id, uuid.UUID) else uuid.UUID(str(parent_trans_id))
        except (TypeError, ValueError):
            return {
                "ok": False,
                "uploaded_filename": name,
                "size_bytes": len(payload),
                "file_role": "asset",
                "error": "Invalid parent_trans_id for supplemental file.",
            }
        parent = db.get(DimJobTrans, parent_id)
        if parent and parent.source == DELIVERABLE_SOURCE:
            proj_id = parent.proj_id
        else:
            parent_id = None

    if proj_id is None:
        resolved_project = project_code or parse_project_code(name)
        proj_id = ensure_deliv_proj_id(db, resolved_project, created_by=created_by)

    if proj_id is None and parent_id is None:
        return {
            "ok": False,
            "uploaded_filename": name,
            "size_bytes": len(payload),
            "file_role": "asset",
            "error": (
                "Could not resolve a project for this asset. Provide a project_code, "
                "an explicit parent_trans_id, or include it alongside a primary deliverable file."
            ),
        }

    dup_query = select(DelivAsset).where(func.lower(DelivAsset.file_hash) == file_hash)
    if parent_id is not None:
        dup_query = dup_query.where(DelivAsset.trans_id == parent_id)
    else:
        dup_query = dup_query.where(DelivAsset.proj_id == proj_id)
    existing = db.scalars(dup_query.limit(1)).first()
    if existing:
        return {
            "ok": True,
            "uploaded_filename": name,
            "size_bytes": len(payload),
            "file_role": "asset",
            "ingest_id": str(parent_id) if parent_id else None,
            "project_id": str(proj_id) if proj_id else None,
            "supplemental_id": str(existing.asset_id),
            "etl_status": "duplicate",
            "etl_message": "Asset already linked (same SHA-256 hash).",
            "file_hash_sha256": file_hash,
        }

    row = DelivAsset(
        proj_id=proj_id,
        trans_id=parent_id,
        file_name=Path(name).name,
        file_ext=file_ext(name) or None,
        content_type=content_type_for(name),
        file_hash=file_hash,
        file_data=payload,
        payload=asset_payload or {"role": "supplemental"},
        created_by=created_by,
    )
    db.add(row)
    db.flush()
    return {
        "ok": True,
        "uploaded_filename": name,
        "size_bytes": len(payload),
        "file_role": "asset",
        "ingest_id": str(parent_id) if parent_id else None,
        "project_id": str(proj_id) if proj_id else None,
        "supplemental_id": str(row.asset_id),
        "content_type": row.content_type,
        "etl_status": "loaded",
        "file_hash_sha256": file_hash,
    }


def _upload_failure_row(
    filename: str,
    payload: bytes,
    error: str,
    *,
    file_role: str,
    request_id: str | None = None,
) -> dict[str, Any]:
    row: dict[str, Any] = {
        "ok": False,
        "uploaded_filename": filename,
        "size_bytes": len(payload),
        "file_role": file_role,
        "error": error[:500],
    }
    if request_id:
        row["request_id"] = request_id
    return row


def _append_embedded_assets_safe(
    db: Session,
    row: dict[str, Any],
    *,
    parent_trans_id: str | None,
    project_code: str | None,
    filename: str,
    payload: bytes,
    created_by: str | None,
) -> None:
    try:
        embedded_assets = register_workbook_embedded_images(
            db,
            parent_trans_id=parent_trans_id,
            project_code=project_code,
            source_filename=filename,
            workbook_payload=payload,
            created_by=created_by,
        )
        _append_embedded_asset_summary(row, embedded_assets)
    except Exception as exc:
        row["embedded_asset_errors"] = [safe_upload_error(exc)]


def _append_embedded_asset_summary(row: dict[str, Any], embedded_assets: list[dict[str, Any]]) -> None:
    if not embedded_assets:
        return
    row["embedded_assets"] = embedded_assets
    saved = [asset for asset in embedded_assets if asset.get("ok")]
    row["embedded_asset_count"] = len(saved)
    failed = [asset for asset in embedded_assets if not asset.get("ok")]
    if failed:
        row["embedded_asset_errors"] = [str(asset.get("error") or "Unknown error") for asset in failed]
        if row.get("ok"):
            message = row.get("etl_message") or ""
            suffix = f"Embedded image save failed for {len(failed)} file(s)."
            row["etl_message"] = f"{message} {suffix}".strip() if message else suffix


def register_workbook_embedded_images(
    db: Session,
    *,
    parent_trans_id: str | uuid.UUID | None,
    project_code: str | None,
    source_filename: str,
    workbook_payload: bytes,
    created_by: str | None,
    worksheet_names: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Persist worksheet-embedded images from a deliverable workbook as tbl_deliv_assets rows."""
    if not is_workbook_image_candidate(source_filename, workbook_payload):
        return []

    try:
        images = extract_workbook_embedded_images(
            source_filename,
            workbook_payload,
            worksheet_names=worksheet_names,
        )
    except Exception as exc:
        return [{"ok": False, "error": safe_upload_error(exc)}]
    if not images:
        return []

    results: list[dict[str, Any]] = []
    for image in images:
        row = register_supplemental_file(
            db,
            parent_trans_id=parent_trans_id,
            project_code=project_code,
            filename=image.filename,
            payload=image.payload,
            created_by=created_by,
            file_hash=embedded_image_hash(image),
            asset_payload={
                "role": "embedded",
                "source_file": Path(source_filename).name,
                "source_sheet": image.sheet_name,
                "image_index": image.index,
            },
        )
        if row.get("ok"):
            row["deliv_type_name"] = "Project Asset"
            row["embedded"] = True
            row["source_sheet"] = image.sheet_name
        results.append(row)
    return results


def get_deliverable_asset(db: Session, asset_id: str) -> DelivAsset:
    """Fetch a stored deliverable asset (image/pdf/kmz/…) for download/viewing."""
    try:
        asset_uuid = uuid.UUID(str(asset_id))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid asset id.") from None
    asset = db.get(DelivAsset, asset_uuid)
    if not asset or asset.file_data is None:
        raise HTTPException(status_code=404, detail="Asset not found.")
    return asset


def plot_deliverable_files(
    db: Session,
    *,
    project_code: str | None,
    location_index: str | None = None,
    files: list[tuple[str, bytes]],
    created_by: str | None,
    request_id: str,
    deliv_type_name: str | None = None,
    file_type_overrides: list[str | None] | None = None,
    file_overrides: list[dict[str, Any]] | None = None,
    parent_trans_id: str | None = None,
    **_ignored: Any,
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    pipeline = get_pipeline(reload=True)
    primary_jobs: list[tuple[int, str, bytes, str | None, str | None, str | None, str | None]] = []
    asset_jobs: list[tuple[int, str, bytes, str | None, str | None]] = []
    results_by_index: dict[int, dict[str, Any]] = {}

    def _override_at(index: int) -> dict[str, Any]:
        if file_overrides and index < len(file_overrides) and isinstance(file_overrides[index], dict):
            return file_overrides[index]
        return {}

    for index, (filename, payload) in enumerate(files):
        override = _override_at(index)
        file_project = override.get("project_code") or project_code
        file_location = override.get("location_id") or location_index
        file_movement = override.get("movement_override")
        type_override = deliv_type_name
        if override.get("deliv_type_name"):
            type_override = override["deliv_type_name"]
        elif file_type_overrides and index < len(file_type_overrides) and file_type_overrides[index]:
            type_override = file_type_overrides[index]

        role = classify_file_role(filename)
        if role == "asset":
            asset_jobs.append((index, filename, payload, file_project, file_location))
            continue
        primary_jobs.append(
            (index, filename, payload, type_override, file_project, file_location, file_movement)
        )

    primary_results: list[dict[str, Any]] = []
    for index, filename, payload, override, file_project, file_location, file_movement in primary_jobs:
        try:
            scope_proj_id, scope_loc_id, resolved_location = _ensure_upload_scope(
                db,
                project_code=file_project,
                location_index=file_location,
                created_by=created_by,
            )
            result = pipeline.run(
                db,
                filename=filename,
                payload=payload,
                project_code=file_project,
                created_by=created_by,
                deliv_type_override=override,
                location_index=resolved_location,
                movement_override=file_movement,
            )
            row = result.as_dict()
            if result.ok:
                row["file_role"] = "primary"
                row["request_id"] = request_id
                row = _apply_upload_scope_to_row(
                    row,
                    scope_proj_id=scope_proj_id,
                    scope_loc_id=scope_loc_id,
                    resolved_location=resolved_location,
                )
                _append_embedded_assets_safe(
                    db,
                    row,
                    parent_trans_id=row.get("ingest_id"),
                    project_code=file_project,
                    filename=filename,
                    payload=payload,
                    created_by=created_by,
                )
                results_by_index[index] = row
                primary_results.append(row)
                continue

            # Keep structured primary failures as errors (no phantom asset row).
            if file_ext(filename) in _STRUCTURED_PRIMARY_EXTS:
                row["file_role"] = "primary"
                row["request_id"] = request_id
                row["error"] = (
                    result.error
                    or "Could not extract deliverable rows from this file."
                )
                row = _apply_upload_scope_to_row(
                    row,
                    scope_proj_id=scope_proj_id,
                    scope_loc_id=scope_loc_id,
                    resolved_location=resolved_location,
                )
                results_by_index[index] = row
                continue

            parent_id = _pick_parent_ingest_id(
                filename=filename,
                primary_results=primary_results,
                parent_trans_id=parent_trans_id,
            )
            asset_row = register_supplemental_file(
                db,
                parent_trans_id=parent_id,
                project_code=file_project,
                filename=filename,
                payload=payload,
                created_by=created_by,
            )
            asset_row["request_id"] = request_id
            asset_row["file_role"] = "asset"
            if asset_row.get("ok"):
                asset_row["deliv_type_name"] = "Project Asset"
                asset_row["etl_status"] = asset_row.get("etl_status") or "stored"
                asset_row["etl_message"] = (
                    asset_row.get("etl_message")
                    or result.error
                    or "Stored as project asset (no parser matched this file)."
                )
            asset_row = _apply_upload_scope_to_row(
                asset_row,
                scope_proj_id=scope_proj_id,
                scope_loc_id=scope_loc_id,
                resolved_location=resolved_location,
            )
            if is_workbook_image_candidate(filename, payload):
                _append_embedded_assets_safe(
                    db,
                    asset_row,
                    parent_trans_id=asset_row.get("ingest_id") or parent_id,
                    project_code=file_project,
                    filename=filename,
                    payload=payload,
                    created_by=created_by,
                )
            results_by_index[index] = asset_row
        except Exception as exc:
            db.rollback()
            results_by_index[index] = _upload_failure_row(
                filename,
                payload,
                safe_upload_error(exc),
                file_role="primary",
                request_id=request_id,
            )

    for index, filename, payload, file_project, file_location in asset_jobs:
        try:
            scope_proj_id, scope_loc_id, resolved_location = _ensure_upload_scope(
                db,
                project_code=file_project,
                location_index=file_location,
                created_by=created_by,
            )
            parent_id = _pick_parent_ingest_id(
                filename=filename,
                primary_results=primary_results,
                parent_trans_id=parent_trans_id,
            )
            row = register_supplemental_file(
                db,
                parent_trans_id=parent_id,
                project_code=file_project,
                filename=filename,
                payload=payload,
                created_by=created_by,
            )
            row["request_id"] = request_id
            row["file_role"] = "asset"
            if row.get("ok"):
                row["deliv_type_name"] = "Project Asset"
            row = _apply_upload_scope_to_row(
                row,
                scope_proj_id=scope_proj_id,
                scope_loc_id=scope_loc_id,
                resolved_location=resolved_location,
            )
            results_by_index[index] = row
        except Exception as exc:
            db.rollback()
            results_by_index[index] = _upload_failure_row(
                filename,
                payload,
                safe_upload_error(exc),
                file_role="asset",
                request_id=request_id,
            )

    results = [
        results_by_index.get(
            i,
            _upload_failure_row("", b"", "Upload slot was not processed.", file_role="primary", request_id=request_id),
        )
        for i in range(len(files))
    ]
    if not any(row.get("ok") for row in results):
        failed = [row for row in results if not row.get("ok")]
        message = failed[0].get("error") if failed else "No deliverable rows were saved."
        raise HTTPException(status_code=400, detail=message)

    db.commit()
    return results
