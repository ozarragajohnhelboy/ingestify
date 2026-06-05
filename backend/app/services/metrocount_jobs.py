from __future__ import annotations

import hashlib
import tempfile
from pathlib import Path
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.generator import DimJobTrans
from app.processors.metrocount import (
    MC_DIM_JOB_TRANS_SOURCES,
    build_mc_validation_report,
    mc_validation_report_allows_db_save,
    extract_mc_movement_from_filename,
    extract_mc_loc_index_from_filename,
    ingest_mc_class_txt_rows,
    normalize_mc_txt_rows,
    ingest_mc_txt_rows,
    parse_mc_txt_file,
    process_mc_txt_file,
    validate_mc_filename,
    validate_mc_upload_file,
)
from app.services import job_trans_store

settings = get_settings()


from app.services.metrocount_project import effective_metrocount_project_ref as _effective_metrocount_project_ref


def _class_selection_signature(
    *,
    detected_kind: str | None,
    filename_movement: str | None,
    class_movement_pair: str | None,
    class_movement_override: str | None,
) -> str | None:
    # Only class files with no filename movement require explicit UI mapping.
    if detected_kind != "class" or filename_movement is not None:
        return None
    if class_movement_pair:
        return f"pair:{class_movement_pair}"
    if class_movement_override:
        return f"override:{class_movement_override}"
    return None


def _load_mc_dim(db: Session, job_trans_id: str | None) -> DimJobTrans | None:
    if not job_trans_id:
        return None
    return job_trans_store.get_dim_job_trans_by_trans_id(db, job_trans_id)


def _duplicate_response(
    *,
    db: Session,
    result: dict[str, Any],
    dim: DimJobTrans | None,
    existing: DimJobTrans,
    content_hash: str,
    selection_signature: str | None,
) -> dict[str, Any]:
    if dim is not None and dim.trans_id != existing.trans_id:
        db.delete(dim)
        dim = None
    return {
        **result,
        "db_saved": False,
        "duplicate_skipped": True,
        "inserted_count": 0,
        "run_trans_id": str(existing.trans_id),
        "source_trans_id": str(existing.trans_id),
        "existing_trans_id": str(existing.trans_id),
        "overwritten": False,
        "project_code": existing.project_code,
        "loc_index": (existing.payload or {}).get("loc_index"),
        "loc_id": (existing.payload or {}).get("loc_id"),
    }


def process_metrocount_payload(
    db: Session,
    *,
    filename: str,
    payload: bytes,
    project_ref: str | None,
    movement_dir_1: Literal["NT", "ST", "ET", "WT"] | None,
    movement_dir_2: Literal["NT", "ST", "ET", "WT"] | None,
    movement_override: Literal["NT", "ST", "ET", "WT"] | None,
    request_id: str,
    created_by: str | None = None,
    job_trans_id: str | None = None,
) -> dict[str, Any]:
    if not filename:
        raise ValueError("Missing filename")
    if Path(filename).suffix.lower() not in {".txt", ".prn"}:
        raise ValueError("Only .txt or .prn MetroCount files are supported")

    filename_error = validate_mc_filename(filename)
    if filename_error:
        raise ValueError(filename_error)

    if not payload:
        raise ValueError("Empty file")

    max_bytes = int(settings.upload_max_file_mb) * 1024 * 1024
    if len(payload) > max_bytes:
        raise ValueError(f"File exceeds max size of {settings.upload_max_file_mb} MB")

    if b"\x00" in payload:
        raise ValueError("Binary/corrupt TXT is not supported")

    try:
        payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("TXT must be UTF-8/ASCII readable") from exc

    content_hash = hashlib.sha256(payload).hexdigest()
    with tempfile.NamedTemporaryFile(delete=False, suffix=".txt") as tmp:
        tmp.write(payload)
        tmp_path = Path(tmp.name)

    try:
        validation_errors, validation_warnings, detected_kind = validate_mc_upload_file(
            tmp_path,
            original_filename=filename,
        )

        filename_movement = extract_mc_movement_from_filename(filename)
        class_movement_pair: str | None = None
        class_movement_override: str | None = None
        if detected_kind == "class" and filename_movement is None:
            has_dir1 = movement_dir_1 is not None
            has_dir2 = movement_dir_2 is not None
            if has_dir1 != has_dir2:
                raise ValueError("Both movement_dir_1 and movement_dir_2 are required")

            if has_dir1 and has_dir2:
                opposite = {"NT": "ST", "ST": "NT", "ET": "WT", "WT": "ET"}
                if opposite[movement_dir_1] != movement_dir_2:
                    raise ValueError("Movement pair must be opposite directions only (NT/ST, ST/NT, ET/WT, WT/ET)")
                class_movement_pair = f"{movement_dir_1}/{movement_dir_2}"
            else:
                class_movement_override = movement_override

        selection_signature = _class_selection_signature(
            detected_kind=detected_kind,
            filename_movement=filename_movement,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override,
        )

        result = process_mc_txt_file(
            tmp_path,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override,
        )
        if not result:
            raise ValueError("Unable to classify or parse MetroCount TXT")

        result["kind"] = detected_kind or result.get("kind")
        result["meta"] = {
            **(result.get("meta") or {}),
            "validation_warnings": validation_warnings,
            "validation_errors": validation_errors,
        }

        parsed = parse_mc_txt_file(tmp_path)
        if not parsed or not parsed.get("rows"):
            raise ValueError("File parsed but has no data rows")

        if parsed.get("kind") == "class":
            normalized_rows = normalize_mc_txt_rows(
                {
                    **parsed,
                    "kind": "class",
                    "site_name": parsed.get("site_name") or Path(filename).stem,
                    "source_file": filename,
                },
                class_movement_pair=class_movement_pair,
                class_movement_override=class_movement_override,
            )
        else:
            normalized_rows = normalize_mc_txt_rows({**parsed, "kind": "volume", "source_file": filename})

        result["validation_report"] = build_mc_validation_report(
            {**parsed, "kind": parsed.get("kind") or result.get("kind")},
            normalized_rows,
            validation_warnings=[
                *[f"[error] {message}" for message in validation_errors],
                *[f"[warning] {message}" for message in validation_warnings],
            ],
        )

        effective_project_ref = _effective_metrocount_project_ref(project_ref)
        loc_index = extract_mc_loc_index_from_filename(filename)

        dim = _load_mc_dim(db, job_trans_id)
        existing = job_trans_store.find_existing_source_by_hash(
            db,
            proj_id=None,
            source=MC_DIM_JOB_TRANS_SOURCES,
            content_hash=content_hash,
            exclude_trans_id=dim.trans_id if dim is not None else None,
        )
        if existing is not None:
            existing_payload = existing.payload or {}
            existing_signature = existing_payload.get("class_movement_selection")
            if selection_signature is not None and existing_signature != selection_signature:
                existing = None

        if existing is not None:
            response = _duplicate_response(
                db=db,
                result=result,
                dim=dim,
                existing=existing,
                content_hash=content_hash,
                selection_signature=selection_signature,
            )
            db.commit()
            return response

        if not mc_validation_report_allows_db_save(result["validation_report"]):
            db.commit()
            return {
                **result,
                "db_saved": False,
                "duplicate_skipped": False,
                "inserted_count": 0,
                "run_trans_id": str(dim.trans_id) if dim is not None else None,
                "source_trans_id": None,
                "existing_trans_id": None,
                "overwritten": False,
            }

        source = {
            "object_name": filename,
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
        }
        if dim is None:
            dim = job_trans_store.create_mc_dim_job_trans(
                db,
                project_ref=effective_project_ref,
                file_name=filename,
                object_etag=content_hash,
                file_size_bytes=len(payload),
                payload={
                    "request_id": request_id,
                    "location_id": loc_index,
                    "loc_index": loc_index,
                },
                created_by=created_by,
            )

        if parsed.get("kind") == "class":
            inserted = ingest_mc_class_txt_rows(
                db,
                dim=dim,
                source=source,
                parsed=parsed,
                class_movement_pair=class_movement_pair,
                class_movement_override=class_movement_override,
            )
            parser_name = "metrocount_txt_class"
            capture_date = parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None
        else:
            inserted = ingest_mc_txt_rows(db, dim=dim, source=source, parsed=parsed)
            parser_name = "metrocount_txt_volume"
            capture_date = parsed.get("filter_start")

        dim.payload = {
            **(dim.payload or {}),
            "content_hash": content_hash,
            "class_movement_pair": class_movement_pair,
            "class_movement_override": class_movement_override,
            "class_movement_selection": selection_signature,
            "kind": result["kind"],
            "row_count": result["row_count"],
            "inserted_count": inserted,
            "overwritten": False,
            "overwritten_trans_id": None,
        }
        dim.status = "downloaded"
        dim._payload_set("ingest_status", "downloaded")
        dim.file_name = filename
        dim.capture_date = capture_date
        dim.parsing_method = parser_name

        db.commit()

        trans_id = str(dim.trans_id)
        return {
            **result,
            "db_saved": True,
            "duplicate_skipped": False,
            "inserted_count": inserted,
            "run_trans_id": trans_id,
            "source_trans_id": trans_id,
            "existing_trans_id": None,
            "overwritten": False,
            "project_id": effective_project_ref,
            "project_code": dim.project_code,
            "loc_index": dim._payload_get("loc_index") or loc_index,
            "loc_id": dim._payload_get("loc_id"),
        }
    except Exception:
        db.rollback()
        raise
    finally:
        tmp_path.unlink(missing_ok=True)
