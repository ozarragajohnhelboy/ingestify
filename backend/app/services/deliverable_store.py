"""Parse deliverable files via plugin pipeline → dim_deliv_* / tbl_deliv_* star schema."""

from __future__ import annotations

import hashlib
from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.deliverable.deliverable_types import deliverable_type_catalog
from app.ingest.pipeline import get_pipeline
from app.services.project_identity import parse_project_code

DELIVERABLE_TYPE_NAMES = tuple(item["deliv_type_name"] for item in deliverable_type_catalog())


def _file_sha256_hex(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest().lower()


def _existing_hash_count(db: Session, file_hash_sha256: str) -> int:
    normalized = str(file_hash_sha256 or "").strip().lower()
    if not normalized:
        return 0
    return int(
        db.scalar(
            text(
                "SELECT COUNT(*) FROM dim_deliv_job_trans "
                "WHERE LOWER(file_hash) = :file_hash"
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
    rows = db.execute(
        text(
            """
            SELECT deliv_type_id::text, deliv_type_name
            FROM dim_deliv_type
            ORDER BY deliv_type_name
            """
        )
    ).mappings().all()
    deliv_types = [
        {
            "deliv_type_id": row["deliv_type_id"],
            "deliv_type_name": row["deliv_type_name"],
        }
        for row in rows
    ]
    if not deliv_types:
        deliv_types = deliverable_type_catalog()
    return {
        "deliv_types": deliv_types,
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


def plot_deliverable_files(
    db: Session,
    *,
    project_code: str | None,
    files: list[tuple[str, bytes]],
    created_by: str | None,
    request_id: str,
    deliv_type_name: str | None = None,
    file_type_overrides: list[str | None] | None = None,
    **_ignored: Any,
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    pipeline = get_pipeline(reload=True)
    results: list[dict[str, Any]] = []
    for index, (filename, payload) in enumerate(files):
        override = deliv_type_name
        if file_type_overrides and index < len(file_type_overrides) and file_type_overrides[index]:
            override = file_type_overrides[index]

        result = pipeline.run(
            db,
            filename=filename,
            payload=payload,
            project_code=project_code,
            created_by=created_by,
            deliv_type_override=override,
        )
        row = result.as_dict()
        row["request_id"] = request_id
        results.append(row)

    if not any(row.get("ok") for row in results):
        failed = [row for row in results if not row.get("ok")]
        message = failed[0].get("error") if failed else "No deliverable rows were saved."
        raise HTTPException(status_code=400, detail=message)

    db.commit()
    return results
