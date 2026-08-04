"""MetroCount async job orchestration (parse-then-persist workflow)."""
from __future__ import annotations

import hashlib
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from collections.abc import Callable
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.config import get_settings
from app.metrocount.mc_parse import (
    MC_DIM_JOB_TRANS_SOURCES,
    build_mc_validation_report,
    mc_volume_direction_resolved,
    mc_volume_requires_direction_choice,
    extract_mc_movement_from_filename,
    extract_mc_loc_index_from_filename,
    normalize_mc_txt_rows,
    normalize_mc_transactions,
    parse_mc_txt_file,
    process_mc_txt_file,
    validate_mc_filename,
    validate_mc_preupload_file,
    validate_mc_upload_file,
)
from app.metrocount.mc_project import effective_metrocount_project_ref as _effective_metrocount_project_ref
from app.metrocount.mc_records import upload_to_mc_row
from app.metrocount.ingestify.mc_publish import publish_mc_batch
from app.metrocount.mc_trans_object import fetch_metrocount_analytics_rows
from app.services.trans_object_store import analytics_rows_from_normalized
from app.models.db import DimJobTrans
from app.services import job_trans_store

settings = get_settings()


def _movement_selection_signature(
    *,
    detected_kind: str | None,
    filename_movement: str | None,
    class_movement_pair: str | None,
    class_movement_override: str | None,
    volume_movement_override: str | None = None,
) -> str | None:
    if detected_kind == "class" and filename_movement is None:
        if class_movement_pair:
            return f"pair:{class_movement_pair}"
        if class_movement_override:
            return f"override:{class_movement_override}"
    if detected_kind == "volume" and volume_movement_override:
        return f"volume_override:{volume_movement_override}"
    return None


def _is_legacy_queue_job_dim(dim: DimJobTrans) -> bool:
    """True for dim rows created by the removed RabbitMQ async-job pipeline."""
    payload = dim.payload or {}
    return bool(payload.get("job_type")) or bool(payload.get("idempotency_key"))


def _load_mc_dim(db: Session, job_trans_id: str | None) -> DimJobTrans | None:
    if not job_trans_id:
        return None
    return job_trans_store.get_dim_job_trans_by_trans_id(db, job_trans_id)


def _stored_content_hash(dim: DimJobTrans) -> str:
    return job_trans_store.stored_metrocount_file_hash(dim)


def _compact_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Drop null values before persisting JSON payload."""
    return {key: value for key, value in payload.items() if value is not None}


_MC_DIM_REDUNDANT_PAYLOAD_KEYS = frozenset(
    {
        "content_hash",
        "interval_count",
        "class_movement_pair",
        "class_movement_override",
        "volume_movement_override",
        "location_id",
        "loc_index",
        "row_count",
        "inserted_count",
        "ingest_status",
    }
)


def mc_dim_extra_payload(
    *,
    request_id: str | None = None,
    file_hash: str | None = None,
    class_movement_selection: str | None = None,
    prior_trans_id: str | None = None,
    appended: bool | None = None,
    loc_id: str | None = None,
    raw_text: str | None = None,
    validation_report: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Minimal dim_job_trans payload extras for MetroCount source files."""
    return _compact_payload(
        {
            "request_id": request_id,
            "file_hash": file_hash,
            "class_movement_selection": class_movement_selection,
            "prior_trans_id": prior_trans_id if appended else None,
            "appended": appended or None,
            "loc_id": loc_id,
            "raw_text": raw_text,
            "validation_report": validation_report,
        }
    )


def apply_mc_dim_extra_payload(dim: DimJobTrans, **kwargs: Any) -> None:
    """Merge concise MetroCount extras and drop denormalized payload keys."""
    extra = mc_dim_extra_payload(**kwargs)
    payload = dict(dim.payload or {})
    for key in _MC_DIM_REDUNDANT_PAYLOAD_KEYS:
        payload.pop(key, None)
    dim.payload = {**payload, **extra}


def _find_unchanged_upload(
    db: Session,
    *,
    project,
    content_hash: str,
    selection_signature: str | None,
    exclude_trans_id,
) -> DimJobTrans | None:
    """Prior upload with identical bytes and movement selection within project scope."""
    existing = job_trans_store.find_existing_source_by_hash(
        db,
        proj_id=project.proj_id if project else None,
        source=MC_DIM_JOB_TRANS_SOURCES,
        content_hash=content_hash,
        exclude_trans_id=exclude_trans_id,
    )
    if existing is None:
        return None
    existing_signature = (existing.payload or {}).get("class_movement_selection")
    if selection_signature is not None and existing_signature != selection_signature:
        return None
    return existing


def _should_append_prior_upload(
    prior_upload: DimJobTrans | None,
    *,
    content_hash: str,
    selection_signature: str | None,
) -> bool:
    if prior_upload is None:
        return False
    prior_hash = _stored_content_hash(prior_upload)
    if prior_hash != content_hash.strip().lower():
        return True
    prior_signature = (prior_upload.payload or {}).get("class_movement_selection")
    return selection_signature is not None and prior_signature != selection_signature


def _find_latest_prior_upload(
    db: Session,
    *,
    project,
    filename: str,
    exclude_trans_id,
) -> DimJobTrans | None:
    """Latest prior download for this filename within the effective project scope."""
    if project is not None and project.proj_id is not None:
        return job_trans_store.find_existing_source_by_filename(
            db,
            proj_id=project.proj_id,
            source=MC_DIM_JOB_TRANS_SOURCES,
            file_name=filename,
            exclude_trans_id=exclude_trans_id,
        )
    rows = job_trans_store.find_existing_sources_by_filenames_global(
        db,
        source=MC_DIM_JOB_TRANS_SOURCES,
        file_names=[filename],
    )
    if exclude_trans_id is not None:
        exclude_uid = str(exclude_trans_id)
        rows = [row for row in rows if str(row.trans_id) != exclude_uid]
    return rows[0] if rows else None


def _duplicate_response(
    *,
    db: Session,
    result: dict[str, Any],
    dim: DimJobTrans | None,
    existing: DimJobTrans,
    content_hash: str,
    selection_signature: str | None,
) -> dict[str, Any]:
    if dim is not None and dim.trans_id != existing.trans_id and not _is_legacy_queue_job_dim(dim):
        db.delete(dim)
        dim = None
    existing_rows = _mc_analytics_rows_for_trans(db, trans_id=str(existing.trans_id))
    return {
        **result,
        "rows": existing_rows,
        "db_saved": False,
        "duplicate_skipped": True,
        "inserted_count": 0,
        "run_trans_id": str(existing.trans_id),
        "source_trans_id": str(existing.trans_id),
        "existing_trans_id": str(existing.trans_id),
        "overwritten": False,
        "appended": False,
        "prior_trans_id": None,
        "project_code": existing.project_code,
        "loc_index": (existing.payload or {}).get("loc_index")
        or extract_mc_loc_index_from_filename(
            getattr(existing, "file_name", None) or getattr(existing, "object_name", None) or ""
        ),
        "loc_id": (existing.payload or {}).get("loc_id"),
    }


def _mc_analytics_rows_for_trans(db: Session, *, trans_id: str | None) -> list[dict[str, Any]]:
    return fetch_metrocount_analytics_rows(db, trans_id=trans_id)


def _resolve_mc_analytics_rows(
    db: Session,
    *,
    trans_id: str | None,
    normalized_rows: list[Any],
) -> list[dict[str, Any]]:
    """Prefer DB rows; fall back to parsed rows when pubsub ingest has not landed yet."""
    result_rows = _mc_analytics_rows_for_trans(db, trans_id=trans_id)
    if result_rows:
        return result_rows
    return analytics_rows_from_normalized(normalized_rows)


def _publish_mc_normalized_rows(
    db: Session,
    *,
    dim: DimJobTrans,
    normalized_rows: list,
    loc_id: Any | None = None,
    object_name: str | None = None,
    site_name: str | None = None,
    pubsub: Any | None = None,
) -> int:
    if pubsub is None:
        from app.trj.ingestify.runtime import get_ingestify_runtime

        pubsub = get_ingestify_runtime().pubsub
    if loc_id is None:
        loc_id, _ = job_trans_store.ensure_mc_loc_id_for_file(
            db,
            dim=dim,
            filename=object_name or "",
            site_name=site_name,
        )
        if loc_id:
            dim._payload_set("loc_id", str(loc_id))

    # Rust COPY uses its own Postgres connection. Parent dim_job_trans (and any
    # new dim_loc) must already be committed — otherwise tbl_job_trans hits
    # tbl_job_trans_trans_id_fkey. The old InsertPubSub queue hid this race
    # because it flushed after the outer session.commit().
    db.flush()
    db.commit()

    row_dicts = [upload_to_mc_row(txn) for txn in normalized_rows]
    mappings = job_trans_store._mc_bulk_mappings(db, [(dim, row_dicts, loc_id)])
    return publish_mc_batch(pubsub, mappings)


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
    progress_callback: Callable[[dict[str, Any]], None] | None = None,
    force_new_version: bool = False,
) -> dict[str, Any]:
    def _report_progress(phase: str, percent: int) -> None:
        if progress_callback is None:
            return
        progress_callback(
            {
                "phase": phase,
                "percent": max(0, min(100, int(percent))),
            }
        )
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
        _report_progress("parsing", 10)
        preupload_errors, detected_kind = validate_mc_preupload_file(
            tmp_path,
            original_filename=filename,
        )
        if preupload_errors:
            raise ValueError(preupload_errors[0])

        validation_errors, validation_warnings, upload_kind = validate_mc_upload_file(
            tmp_path,
            original_filename=filename,
        )
        detected_kind = detected_kind or upload_kind

        filename_movement = extract_mc_movement_from_filename(filename)
        class_movement_pair: str | None = None
        class_movement_override: str | None = None
        volume_movement_override: str | None = None
        if detected_kind == "volume":
            parsed_for_direction = parse_mc_txt_file(tmp_path)
            if parsed_for_direction and mc_volume_requires_direction_choice(
                parsed_for_direction,
                original_filename=filename,
            ):
                if not mc_volume_direction_resolved(
                    parsed_for_direction,
                    original_filename=filename,
                    movement_override=movement_override,
                ):
                    raise ValueError(
                        "Volume/PRN file is missing direction/bound in header; select a direction before upload"
                    )
                volume_movement_override = movement_override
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

        selection_signature = _movement_selection_signature(
            detected_kind=detected_kind,
            filename_movement=filename_movement,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override,
            volume_movement_override=volume_movement_override,
        )

        _report_progress("parsing", 35)
        result = process_mc_txt_file(
            tmp_path,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override or volume_movement_override,
        )
        if not result:
            raise ValueError("Unable to classify or parse MetroCount TXT")

        _report_progress("parsing", 55)
        result["kind"] = detected_kind or result.get("kind")
        result["meta"] = {
            **(result.get("meta") or {}),
            "validation_warnings": validation_warnings,
            "validation_errors": validation_errors,
        }

        parsed = parse_mc_txt_file(tmp_path)
        if not parsed or not parsed.get("rows"):
            raise ValueError("File parsed but has no data rows")
        _report_progress("parsing", 75)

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
            normalized_rows = normalize_mc_txt_rows(
                {**parsed, "kind": "volume", "source_file": filename},
                class_movement_override=volume_movement_override,
            )

        result["validation_report"] = build_mc_validation_report(
            {**parsed, "kind": parsed.get("kind") or result.get("kind")},
            normalized_rows,
            validation_warnings=[
                *[f"[error] {message}" for message in validation_errors],
                *[f"[warning] {message}" for message in validation_warnings],
            ],
        )
        _report_progress("parsing", 100)

        effective_project_ref = _effective_metrocount_project_ref(project_ref)
        loc_index = extract_mc_loc_index_from_filename(filename)

        job_dim = _load_mc_dim(db, job_trans_id)
        legacy_job_dim = job_dim if job_dim is not None and _is_legacy_queue_job_dim(job_dim) else None
        source_dim = None if legacy_job_dim is not None else job_dim

        project = job_trans_store.ensure_project(
            db,
            effective_project_ref,
            created_by=created_by,
        )
        exclude_trans_id = job_dim.trans_id if job_dim is not None else None

        unchanged_upload = _find_unchanged_upload(
            db,
            project=project,
            content_hash=content_hash,
            selection_signature=selection_signature,
            exclude_trans_id=exclude_trans_id,
        )
        if unchanged_upload is not None and not force_new_version:
            response = _duplicate_response(
                db=db,
                result=result,
                dim=job_dim,
                existing=unchanged_upload,
                content_hash=content_hash,
                selection_signature=selection_signature,
            )
            db.commit()
            return response

        prior_upload = _find_latest_prior_upload(
            db,
            project=project,
            filename=filename,
            exclude_trans_id=exclude_trans_id,
        )
        prior_trans_id = str(prior_upload.trans_id) if prior_upload is not None else None
        appended = _should_append_prior_upload(
            prior_upload,
            content_hash=content_hash,
            selection_signature=selection_signature,
        )
        if force_new_version and prior_upload is not None and not appended:
            appended = True

        source = {
            "object_name": filename,
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
        }
        if source_dim is None:
            if legacy_job_dim is not None:
                source_dim = legacy_job_dim
            else:
                source_dim = job_trans_store.create_mc_dim_job_trans(
                    db,
                    project_ref=effective_project_ref,
                    file_name=filename,
                    object_etag=content_hash,
                    file_size_bytes=len(payload),
                    payload=mc_dim_extra_payload(request_id=request_id, file_hash=content_hash),
                    created_by=created_by,
                )

        _report_progress("writing", 15)
        object_name = source.get("object_name") or parsed.get("source_file")
        site_name = parsed.get("site_name") or Path(object_name or "").stem

        if parsed.get("kind") == "class":
            normalized_rows = normalize_mc_transactions(
                {**parsed, "kind": "class", "site_name": site_name, "source_file": object_name},
                class_movement_pair=class_movement_pair,
                class_movement_override=class_movement_override,
            )
            capture_date = parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None
            parser_name = "metrocount_txt_class"
        else:
            normalized_rows = normalize_mc_transactions(
                {**parsed, "kind": "volume", "source_file": object_name},
                class_movement_override=volume_movement_override,
            )
            capture_date = parsed.get("filter_start")
            parser_name = "metrocount_txt_volume"

        inserted = _publish_mc_normalized_rows(
            db,
            dim=source_dim,
            normalized_rows=normalized_rows,
            object_name=object_name,
            site_name=site_name,
        )

        apply_mc_dim_extra_payload(
            source_dim,
            file_hash=content_hash,
            class_movement_selection=selection_signature,
            appended=appended,
            prior_trans_id=prior_trans_id,
            loc_id=source_dim._payload_get("loc_id"),
            raw_text=(
                result.get("raw_text")
                or (result.get("meta") or {}).get("raw_text")
                or payload.decode("utf-8")
            ),
            validation_report=result.get("validation_report"),
        )
        source_dim.status = "downloaded"
        source_dim.file_name = filename
        source_dim.object_name = filename
        source_dim.object_etag = content_hash
        source_dim.file_size_bytes = len(payload)
        source_dim.capture_date = capture_date
        source_dim.parsing_method = parser_name
        source_dim.parse_date = datetime.now(timezone.utc)

        _report_progress("writing", 85)
        db.commit()
        _report_progress("writing", 100)

        trans_id = str(source_dim.trans_id)
        result_rows = _resolve_mc_analytics_rows(
            db,
            trans_id=trans_id,
            normalized_rows=normalized_rows,
        )
        return {
            **result,
            "rows": result_rows,
            "db_saved": True,
            "duplicate_skipped": False,
            "inserted_count": inserted,
            "run_trans_id": trans_id,
            "source_trans_id": trans_id,
            "existing_trans_id": prior_trans_id if appended else None,
            "overwritten": False,
            "appended": appended,
            "prior_trans_id": prior_trans_id if appended else None,
            "project_id": effective_project_ref,
            "project_code": source_dim.project_code,
            "loc_index": loc_index,
            "loc_id": source_dim._payload_get("loc_id"),
        }
    except Exception:
        db.rollback()
        raise
    finally:
        tmp_path.unlink(missing_ok=True)
