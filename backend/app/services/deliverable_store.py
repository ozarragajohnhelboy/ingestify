"""Parse deliverable files via plugin pipeline → shared dim_job_trans + tbl_deliv_* facts."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.count_data.lookups import ensure_deliv_proj_id
from app.deliverable.deliverable_types import deliverable_type_catalog
from app.ingest.file_roles import classify_file_role, content_type_for, file_ext
from app.ingest.loaders.star_schema import DELIVERABLE_SOURCE
from app.ingest.pipeline import get_pipeline
from app.models.db import DelivAsset, DimJobTrans
from app.services.project_identity import parse_project_code

DELIVERABLE_TYPE_NAMES = tuple(item["deliv_type_name"] for item in deliverable_type_catalog())


def _file_sha256_hex(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest().lower()


def _existing_hash_count(db: Session, file_hash_sha256: str) -> int:
    """Count prior deliverable uploads by payload.file_hash on shared dim_job_trans."""
    normalized = str(file_hash_sha256 or "").strip().lower()
    if not normalized:
        return 0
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


def get_deliverable_dimensions(db: Session) -> dict[str, list[dict[str, Any]]]:
    """Return in-memory type labels for UI only — types are not stored in the DB."""
    del db  # dimensions are no longer backed by dim tables
    return {
        "deliv_types": deliverable_type_catalog(),
        "interval_types": [],
        "directions": [],
        "bin_types": [],
    }


def detect_deliverable_files(
    db: Session,
    *,
    project_code: str | None,
    files: list[tuple[str, bytes]],
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    pipeline = get_pipeline(reload=True)
    results: list[dict[str, Any]] = []
    for filename, payload in files:
        name = str(filename or "").strip()
        if not name:
            results.append(
                {"uploaded_filename": "", "size_bytes": len(payload), "ok": False, "error": "Missing filename."}
            )
            continue
        file_hash = _file_sha256_hex(payload)
        existing_count = _existing_hash_count(db, file_hash)
        try:
            workbook = pipeline.read(name, payload)
            detected = pipeline.detect(workbook)
            if not detected.get("ok"):
                results.append(
                    {
                        "uploaded_filename": name,
                        "size_bytes": len(payload),
                        "ok": False,
                        "error": detected.get("error") or "Detection failed.",
                        "file_hash_sha256": file_hash,
                        "existing_count": existing_count,
                        "is_previously_uploaded": existing_count > 0,
                    }
                )
                continue
            results.append(
                {
                    "ok": True,
                    "uploaded_filename": name,
                    "size_bytes": len(payload),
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
                    "error": str(exc),
                    "file_hash_sha256": file_hash,
                    "existing_count": existing_count,
                    "is_previously_uploaded": existing_count > 0,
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
) -> dict[str, Any]:
    """Attach a pdf/jpg/png/kmz/… asset to a project (and, when known, a dim_job_trans row).

    Assets are always linked to a project (proj_id) so they can be tracked and
    retrieved even when uploaded standalone — i.e. with no primary tabular file
    in the same batch. When a primary upload's trans_id is known, it is linked too.
    """
    name = str(filename or "").strip()
    file_hash = _file_sha256_hex(payload)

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
                "file_role": "supplemental",
                "error": "Invalid parent_trans_id for supplemental file.",
            }
        parent = db.get(DimJobTrans, parent_id)
        if not parent or parent.source != DELIVERABLE_SOURCE:
            return {
                "ok": False,
                "uploaded_filename": name,
                "size_bytes": len(payload),
                "file_role": "supplemental",
                "error": f"No deliverable upload found for parent_trans_id={parent_id}.",
            }
        proj_id = parent.proj_id

    if proj_id is None:
        resolved_project = project_code or parse_project_code(name)
        proj_id = ensure_deliv_proj_id(db, resolved_project, created_by=created_by)

    if proj_id is None and parent_id is None:
        return {
            "ok": False,
            "uploaded_filename": name,
            "size_bytes": len(payload),
            "file_role": "supplemental",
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
            "file_role": "supplemental",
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
        payload={"role": "supplemental"},
        created_by=created_by,
    )
    db.add(row)
    db.flush()
    return {
        "ok": True,
        "uploaded_filename": name,
        "size_bytes": len(payload),
        "file_role": "supplemental",
        "ingest_id": str(parent_id) if parent_id else None,
        "project_id": str(proj_id) if proj_id else None,
        "supplemental_id": str(row.asset_id),
        "content_type": row.content_type,
        "etl_status": "loaded",
        "file_hash_sha256": file_hash,
    }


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
    files: list[tuple[str, bytes]],
    created_by: str | None,
    request_id: str,
    deliv_type_name: str | None = None,
    file_type_overrides: list[str | None] | None = None,
    parent_trans_id: str | None = None,
    **_ignored: Any,
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    pipeline = get_pipeline(reload=True)
    primary_jobs: list[tuple[int, str, bytes, str | None]] = []
    supplemental_jobs: list[tuple[int, str, bytes]] = []
    results_by_index: dict[int, dict[str, Any]] = {}

    for index, (filename, payload) in enumerate(files):
        role = classify_file_role(filename)
        if role == "unsupported":
            results_by_index[index] = {
                "ok": False,
                "uploaded_filename": filename,
                "size_bytes": len(payload),
                "file_role": role,
                "error": (
                    f"Unsupported file type '{file_ext(filename) or '(none)'}'. "
                    "Use tabular primary files or supplemental pdf/jpg/png/kmz/docx."
                ),
                "request_id": request_id,
            }
            continue
        if role == "supplemental":
            supplemental_jobs.append((index, filename, payload))
            continue
        override = deliv_type_name
        if file_type_overrides and index < len(file_type_overrides) and file_type_overrides[index]:
            override = file_type_overrides[index]
        primary_jobs.append((index, filename, payload, override))

    primary_results: list[dict[str, Any]] = []
    for index, filename, payload, override in primary_jobs:
        result = pipeline.run(
            db,
            filename=filename,
            payload=payload,
            project_code=project_code,
            created_by=created_by,
            deliv_type_override=override,
        )
        row = result.as_dict()
        row["file_role"] = "primary"
        row["request_id"] = request_id
        results_by_index[index] = row
        primary_results.append(row)

    for index, filename, payload in supplemental_jobs:
        parent_id = _pick_parent_ingest_id(
            filename=filename,
            primary_results=primary_results,
            parent_trans_id=parent_trans_id,
        )
        # Standalone supplemental uploads (e.g. a single image with no tabular
        # primary in the batch) are still saved — linked directly to the project.
        row = register_supplemental_file(
            db,
            parent_trans_id=parent_id,
            project_code=project_code,
            filename=filename,
            payload=payload,
            created_by=created_by,
        )
        row["request_id"] = request_id
        results_by_index[index] = row

    results = [results_by_index[i] for i in range(len(files))]
    if not any(row.get("ok") for row in results):
        failed = [row for row in results if not row.get("ok")]
        message = failed[0].get("error") if failed else "No deliverable rows were saved."
        raise HTTPException(status_code=400, detail=message)

    db.commit()
    return results
