from __future__ import annotations

import hashlib
import tempfile
from pathlib import Path
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.config import get_settings
from app.processors.metrocount import (
    build_mc_validation_report,
    extract_mc_movement_from_filename,
    extract_mc_site_id_from_filename,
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


def _project_ref_from_filename(file_name: str) -> str | None:
    return extract_mc_site_id_from_filename(file_name)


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
            site_name = parsed.get("site_name") or Path(filename).stem
            normalized_rows = normalize_mc_txt_rows(
                {**parsed, "kind": "class", "site_name": site_name, "source_file": filename},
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

        derived_project_ref = _project_ref_from_filename(filename)
        effective_project_ref = derived_project_ref or (project_ref.strip() if project_ref else None)

        run = job_trans_store.create_processing_run(
            db,
            project_ref=effective_project_ref,
            source="mc_txt_api",
            payload={"request_id": request_id, "location_id": None},
            created_by=created_by,
        )

        existing = job_trans_store.find_existing_source_by_hash(
            db,
            proj_id=run.proj_id,
            source="mc_txt",
            content_hash=content_hash,
        )
        if existing is not None and str((existing.file_name or "")).strip().lower() == str(filename).strip().lower():
            existing_payload = existing.payload or {}
            existing_signature = existing_payload.get("class_movement_selection")
            if selection_signature is not None and existing_signature != selection_signature:
                existing = None

        if existing is not None and str((existing.file_name or "")).strip().lower() == str(filename).strip().lower():
            run.status = "reused"
            run.file_name = filename
            run.parsing_method = "metrocount_txt_duplicate"
            run.payload = {
                **(run.payload or {}),
                "kind": result["kind"],
                "row_count": result["row_count"],
                "content_hash": content_hash,
                "class_movement_selection": selection_signature,
                "existing_trans_id": str(existing.trans_id),
            }
            db.commit()
            return {
                **result,
                "db_saved": False,
                "duplicate_skipped": True,
                "inserted_count": 0,
                "run_trans_id": str(run.trans_id),
                "existing_trans_id": str(existing.trans_id),
                "overwritten": False,
            }

        source = {
            "object_name": filename,
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
        }
        if parsed.get("kind") == "class":
            inserted = ingest_mc_class_txt_rows(
                db,
                run=run,
                source=source,
                parsed=parsed,
                class_movement_pair=class_movement_pair,
                class_movement_override=class_movement_override,
            )
            parser_name = "metrocount_txt_class"
            capture_date = parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None
        else:
            inserted = ingest_mc_txt_rows(db, run=run, source=source, parsed=parsed)
            parser_name = "metrocount_txt_volume"
            capture_date = parsed.get("filter_start")

        source_dim = job_trans_store.find_source_dim_for_run(db, run_trans_id=run.trans_id)
        if source_dim is not None:
            source_dim.payload = {
                **(source_dim.payload or {}),
                "content_hash": content_hash,
                "class_movement_pair": class_movement_pair,
                "class_movement_override": class_movement_override,
                "class_movement_selection": selection_signature,
            }

        run.status = "completed"
        run.file_name = filename
        run.capture_date = capture_date
        run.parsing_method = parser_name
        run.payload = {
            **(run.payload or {}),
            "kind": result["kind"],
            "row_count": result["row_count"],
            "inserted_count": inserted,
            "content_hash": content_hash,
            "class_movement_selection": selection_signature,
            "overwritten": False,
            "overwritten_trans_id": None,
        }
        db.commit()

        return {
            **result,
            "db_saved": True,
            "duplicate_skipped": False,
            "inserted_count": inserted,
            "run_trans_id": str(run.trans_id),
            "source_trans_id": str(source_dim.trans_id) if source_dim else None,
            "existing_trans_id": None,
            "overwritten": False,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        tmp_path.unlink(missing_ok=True)
