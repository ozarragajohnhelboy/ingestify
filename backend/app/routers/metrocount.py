from __future__ import annotations

import base64
import hashlib
import logging
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db, get_session_factory
from app.processors.metrocount import (
    build_mc_validation_report,
    mc_volume_direction_resolved,
    mc_volume_requires_direction_choice,
    extract_mc_loc_index_from_filename,
    extract_mc_movement_from_filename,
    MC_DIM_JOB_TRANS_SOURCES,
    normalize_mc_txt_rows,
    parse_mc_txt_file,
    process_mc_txt_file,
    validate_mc_preupload_file,
    validate_mc_filename,
    validate_mc_upload_file,
)
from app.rate_limit import limiter
from app.services.async_contracts import AsyncJobAcceptedResponse, AsyncJobEnvelope, AsyncJobStatus, AsyncJobType
from app.services.async_jobs import build_idempotency_key, create_async_job, set_async_job_status
from app.services.rabbitmq_client import publish_message
from app.services import job_trans_store

router = APIRouter(prefix="/api/metrocount", tags=["metrocount"])
settings = get_settings()
_RL_PROCESS = f"{settings.rate_limit_multipart_per_min}/minute"
_RL_EXISTING = f"{settings.rate_limit_metrocount_existing_per_min}/minute"
logger = logging.getLogger(__name__)


def _stored_content_hash(row: Any) -> str:
    payload = row.payload or {}
    return str(payload.get("content_hash") or payload.get("object_etag") or "").strip().lower()


def _validate_metrocount_payload_or_raise(*, file_name: str, payload: bytes) -> None:
    suffix = Path(file_name).suffix.lower() or ".txt"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(payload)
        tmp_path = Path(tmp.name)
    try:
        validation_errors, _ = validate_mc_preupload_file(tmp_path, original_filename=file_name)
        if validation_errors:
            # Surface the first actionable validation error during enqueue.
            raise HTTPException(status_code=400, detail=validation_errors[0])
    finally:
        tmp_path.unlink(missing_ok=True)


from app.services.metrocount_project import effective_metrocount_project_ref as _effective_metrocount_project_ref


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


class MetroCountProcessResponse(BaseModel):
    kind: Literal["class", "volume"]
    source_file: str
    site_name: str
    row_count: int
    meta: dict[str, Any]
    rows: list[dict[str, Any]]
    db_saved: bool
    duplicate_skipped: bool
    inserted_count: int
    run_trans_id: str | None = None
    source_trans_id: str | None = None
    existing_trans_id: str | None = None
    overwritten: bool = False
    validation_report: dict[str, Any] | None = None


class MetroCountExistingCheckRequest(BaseModel):
    file_names: list[str]
    project_ref: str | None = None
    # sha256 hex of each file's raw bytes, aligned by index with file_names.
    # When present, duplicates are detected by content hash (robust against
    # filename suffixes / project-ID differences) rather than by filename.
    file_hashes: list[str] | None = None


class MetroCountExistingFile(BaseModel):
    file_name: str
    trans_id: str
    created_at: datetime | None = None
    changes_found: bool = False


class MetroCountExistingCheckResponse(BaseModel):
    total_checked: int
    existing: list[MetroCountExistingFile]


class MetroCountProcessAcceptedResponse(AsyncJobAcceptedResponse):
    pass


class MetroCountBulkProcessResponse(BaseModel):
    total_files: int
    processed_files: int
    total_inserted: int
    files: list[MetroCountProcessResponse]


class MetroCountBulkAcceptedFile(BaseModel):
    file_name: str
    job_id: str
    status: AsyncJobStatus
    error: str | None = None


class MetroCountBulkProcessAcceptedResponse(BaseModel):
    total_files: int
    queued_files: int
    failed_files: int
    queue: str
    request_id: str
    files: list[MetroCountBulkAcceptedFile]


class MetroCountPrevalidationFile(BaseModel):
    file_name: str
    kind: Literal["class", "volume"] | None = None
    ok: bool
    errors: list[str]
    requires_direction_choice: bool = False


class MetroCountPrevalidationResponse(BaseModel):
    total_files: int
    ok_files: int
    failed_files: int
    files: list[MetroCountPrevalidationFile]


def _check_existing_metrocount_sources(
    *,
    db: Session,
    file_names: list[str],
    file_hashes: list[str] | None = None,
    project_ref: str | None = None,
) -> MetroCountExistingCheckResponse:
    names = [str(name).strip() for name in (file_names or [])]
    hashes = [str(h).strip().lower() if h else "" for h in (file_hashes or [])]
    requested = [name for name in names if name]
    if not requested:
        return MetroCountExistingCheckResponse(total_checked=0, existing=[])

    found: dict[str, MetroCountExistingFile] = {}

    # Hash and filename checks are scoped to the effective project (real ID or
    # NO_PROJ_ID). The same bytes may exist under another project without
    # blocking upload to this one.
    for idx, file_name in enumerate(names):
        if not file_name:
            continue

        file_hash = hashes[idx] if idx < len(hashes) else ""
        lookup_project_ref = _effective_metrocount_project_ref(project_ref)

        project = job_trans_store.ensure_project(db, lookup_project_ref)
        if project is None:
            continue

        key = f"name:{file_name.strip().lower()}"
        existing_file = found.get(key)

        if file_hash:
            hash_row = job_trans_store.find_existing_source_by_hash(
                db,
                proj_id=project.proj_id,
                source=MC_DIM_JOB_TRANS_SOURCES,
                content_hash=file_hash,
            )
            if hash_row is not None:
                stored_hash = _stored_content_hash(hash_row)
                changes_found = bool(stored_hash and file_hash != stored_hash.lower())
                if existing_file is None:
                    found[key] = MetroCountExistingFile(
                        file_name=str(hash_row.file_name or file_name),
                        trans_id=str(hash_row.trans_id),
                        created_at=hash_row.created_at,
                        changes_found=changes_found,
                    )
                else:
                    existing_file.changes_found = existing_file.changes_found or changes_found

        existing_rows = job_trans_store.find_existing_sources_by_filenames(
            db,
            proj_id=project.proj_id,
            source=MC_DIM_JOB_TRANS_SOURCES,
            file_names=[file_name],
        )

        if not existing_rows:
            continue

        latest = existing_rows[0]
        stored_hash = _stored_content_hash(latest)
        changes_found = bool(file_hash and stored_hash and file_hash != stored_hash)
        existing_file = found.get(key)
        if existing_file is None:
            found[key] = MetroCountExistingFile(
                file_name=str(latest.file_name or file_name),
                trans_id=str(latest.trans_id),
                created_at=latest.created_at,
                changes_found=changes_found,
            )
        else:
            existing_file.changes_found = existing_file.changes_found or changes_found

    existing_sorted = sorted(found.values(), key=lambda row: row.file_name.lower())
    return MetroCountExistingCheckResponse(total_checked=len(requested), existing=existing_sorted)


def _prepare_metrocount_file_for_bulk_insert(
    *,
    db: Session,
    request: Request,
    file_name: str,
    payload: bytes,
    project_ref: str | None,
    movement_dir_1: Literal["NT", "ST", "ET", "WT"] | None,
    movement_dir_2: Literal["NT", "ST", "ET", "WT"] | None,
    movement_override: Literal["NT", "ST", "ET", "WT"] | None,
) -> tuple[MetroCountProcessResponse, tuple[Any, list[dict]] | None]:
    if not file_name:
        raise HTTPException(status_code=400, detail="Missing filename")
    if Path(file_name).suffix.lower() not in {".txt", ".prn"}:
        raise HTTPException(status_code=400, detail="Only .txt or .prn MetroCount files are supported")
    if not payload:
        raise HTTPException(status_code=400, detail="Empty file")

    max_bytes = int(settings.upload_max_file_mb) * 1024 * 1024
    if len(payload) > max_bytes:
        raise HTTPException(status_code=400, detail=f"File exceeds max size of {settings.upload_max_file_mb} MB")
    if b"\x00" in payload:
        raise HTTPException(status_code=400, detail="Binary/corrupt TXT is not supported")
    try:
        payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="TXT must be UTF-8/ASCII readable") from exc

    content_hash = hashlib.sha256(payload).hexdigest()
    with tempfile.NamedTemporaryFile(delete=False, suffix=".txt") as tmp:
        tmp.write(payload)
        tmp_path = Path(tmp.name)

    try:
        validation_errors, validation_warnings, detected_kind = validate_mc_upload_file(
            tmp_path,
            original_filename=file_name,
        )

        filename_movement = extract_mc_movement_from_filename(file_name)
        class_movement_pair: str | None = None
        class_movement_override: str | None = None
        volume_movement_override: str | None = None
        if detected_kind == "volume":
            parsed_for_direction = parse_mc_txt_file(tmp_path)
            if parsed_for_direction and mc_volume_requires_direction_choice(
                parsed_for_direction,
                original_filename=file_name,
            ):
                if not mc_volume_direction_resolved(
                    parsed_for_direction,
                    original_filename=file_name,
                    movement_override=movement_override,
                ):
                    raise HTTPException(
                        status_code=400,
                        detail="Volume/PRN file is missing direction/bound in header; select a direction before upload",
                    )
                volume_movement_override = movement_override
        if detected_kind == "class" and filename_movement is None:
            has_dir1 = movement_dir_1 is not None
            has_dir2 = movement_dir_2 is not None
            if has_dir1 != has_dir2:
                raise HTTPException(status_code=400, detail="Both movement_dir_1 and movement_dir_2 are required")

            if has_dir1 and has_dir2:
                opposite = {
                    "NT": "ST",
                    "ST": "NT",
                    "ET": "WT",
                    "WT": "ET",
                }
                if opposite[movement_dir_1] != movement_dir_2:
                    raise HTTPException(
                        status_code=400,
                        detail="Movement pair must be opposite directions only (NT/ST, ST/NT, ET/WT, WT/ET)",
                    )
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

        result = process_mc_txt_file(
            tmp_path,
            class_movement_pair=class_movement_pair,
            class_movement_override=class_movement_override or volume_movement_override,
        )
        if not result:
            raise HTTPException(status_code=400, detail="Unable to classify or parse MetroCount TXT")
        # Return the user-uploaded filename (not the temporary path) so UI can map per-file results.
        result["source_file"] = file_name
        result["kind"] = detected_kind or result.get("kind")
        result["meta"] = {
            **(result.get("meta") or {}),
            "validation_warnings": validation_warnings,
            "validation_errors": validation_errors,
        }

        parsed = parse_mc_txt_file(tmp_path)
        if not parsed or not parsed.get("rows"):
            raise HTTPException(status_code=400, detail="File parsed but has no data rows")

        if parsed.get("kind") == "class":
            site_name = parsed.get("site_name") or Path(file_name).stem
            normalized_rows = normalize_mc_txt_rows(
                {**parsed, "kind": "class", "site_name": site_name, "source_file": file_name},
                class_movement_pair=class_movement_pair,
                class_movement_override=class_movement_override,
            )
            parser_name = "metrocount_txt_class"
            capture_date = parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None
            dim_payload = {
                "kind": "class",
                "site_name": site_name,
                "header_lines_raw": parsed.get("header_lines_raw"),
                "footer_lines_raw": parsed.get("footer_lines_raw"),
                "raw_text": parsed.get("raw_text"),
                "interval_count": len(parsed.get("rows", [])),
            }
        else:
            normalized_rows = normalize_mc_txt_rows(
                {**parsed, "kind": "volume", "source_file": file_name},
                class_movement_override=volume_movement_override,
            )
            parser_name = "metrocount_txt_volume"
            capture_date = parsed.get("filter_start")
            dim_payload = {
                "kind": "volume",
                "format": parsed.get("format") or "standard",
                "volume_movement_override": volume_movement_override,
                "site_id": parsed.get("site_id"),
                "site_name": parsed.get("site_name"),
                "channel_a_desc": parsed.get("channel_a_desc"),
                "channel_b_desc": parsed.get("channel_b_desc"),
                "direction_token": parsed.get("direction_token"),
                "filter_start": parsed.get("filter_start").isoformat() if parsed.get("filter_start") else None,
                "filter_end": parsed.get("filter_end").isoformat() if parsed.get("filter_end") else None,
                "header_lines_raw": parsed.get("header_lines_raw"),
                "footer_lines_raw": parsed.get("footer_lines_raw"),
                "raw_text": parsed.get("raw_text"),
                "interval_count": len(parsed.get("rows", [])),
            }

        result["validation_report"] = build_mc_validation_report(
            parsed={**parsed, "kind": parsed.get("kind") or result.get("kind")},
            normalized_rows=normalized_rows,
            validation_warnings=[
                *[f"[error] {message}" for message in validation_errors],
                *[f"[warning] {message}" for message in validation_warnings],
            ],
        )

        effective_project_ref = _effective_metrocount_project_ref(project_ref)
        loc_index = extract_mc_loc_index_from_filename(file_name)
        project = job_trans_store.ensure_project(db, effective_project_ref)

        from app.services.metrocount_jobs import (
            _find_latest_prior_upload,
            _find_unchanged_upload,
            _should_append_prior_upload,
        )

        unchanged_upload = _find_unchanged_upload(
            db,
            project=project,
            content_hash=content_hash,
            selection_signature=selection_signature,
            exclude_trans_id=None,
        )
        if unchanged_upload is not None:
            return (
                MetroCountProcessResponse(
                    **result,
                    db_saved=False,
                    duplicate_skipped=True,
                    inserted_count=0,
                    run_trans_id=str(unchanged_upload.trans_id),
                    source_trans_id=str(unchanged_upload.trans_id),
                    existing_trans_id=str(unchanged_upload.trans_id),
                    overwritten=False,
                ),
                None,
            )

        prior_upload = _find_latest_prior_upload(
            db,
            project=project,
            filename=file_name,
            exclude_trans_id=None,
        )
        prior_trans_id = str(prior_upload.trans_id) if prior_upload is not None else None
        appended = _should_append_prior_upload(
            prior_upload,
            content_hash=content_hash,
            selection_signature=selection_signature,
        )

        dim = job_trans_store.create_mc_dim_job_trans(
            db,
            project_ref=effective_project_ref,
            file_name=file_name,
            object_etag=content_hash,
            file_size_bytes=len(payload),
            capture_date=capture_date,
            parsing_method=parser_name,
            status="downloaded",
            payload={
                **dim_payload,
                "request_id": getattr(request.state, "correlation_id", "unknown"),
                "content_hash": content_hash,
                "class_movement_pair": class_movement_pair,
                "class_movement_override": class_movement_override,
                "class_movement_selection": selection_signature,
                "location_id": loc_index,
                "loc_index": loc_index,
                "prior_trans_id": prior_trans_id if appended else None,
                "appended": appended,
            },
            created_by=getattr(request.state, "created_by", None),
        )

        inserted_count = len(normalized_rows)
        dim.payload = {
            **(dim.payload or {}),
            **dim_payload,
            "content_hash": content_hash,
            "class_movement_pair": class_movement_pair,
            "class_movement_override": class_movement_override,
            "class_movement_selection": selection_signature,
            "kind": result["kind"],
            "row_count": result["row_count"],
            "inserted_count": inserted_count,
            "overwritten": False,
            "appended": appended,
            "prior_trans_id": prior_trans_id if appended else None,
            "overwritten_trans_id": None,
        }
        dim.status = "downloaded"
        dim._payload_set("ingest_status", "downloaded")
        dim.file_name = file_name
        dim.object_name = file_name
        dim.object_etag = content_hash
        dim.file_size_bytes = len(payload)
        dim.capture_date = capture_date
        dim.parsing_method = parser_name

        return (
            MetroCountProcessResponse(
                **result,
                db_saved=True,
                duplicate_skipped=False,
                inserted_count=inserted_count,
                run_trans_id=str(dim.trans_id),
                source_trans_id=str(dim.trans_id),
                existing_trans_id=prior_trans_id if appended else None,
                overwritten=False,
            ),
            (dim, normalized_rows),
        )
    finally:
        tmp_path.unlink(missing_ok=True)


@router.post("/process", response_model=MetroCountProcessResponse)
@limiter.limit(_RL_PROCESS)
async def process_txt_file(
    request: Request,
    file: Annotated[UploadFile, File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    # Backward compatibility for older UI clients.
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountProcessResponse:
    payload = await file.read()
    try:
        response, row_group = _prepare_metrocount_file_for_bulk_insert(
            db=db,
            request=request,
            file_name=file.filename or "",
            payload=payload,
            project_ref=project_ref,
            movement_dir_1=movement_dir_1,
            movement_dir_2=movement_dir_2,
            movement_override=movement_override,
        )
        if row_group is not None:
            inserted = job_trans_store.insert_mc_txt_transactions_bulk(db, row_groups=[row_group])
            response.inserted_count = inserted
        else:
            response.inserted_count = 0
        db.commit()
        return response
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("metrocount process failed")
        raise HTTPException(status_code=500, detail=f"MetroCount process failed: {exc}") from exc


@router.post("/process/bulk", response_model=MetroCountBulkProcessResponse)
@limiter.limit(_RL_PROCESS)
async def process_txt_files_bulk(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountBulkProcessResponse:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required")

    responses: list[MetroCountProcessResponse] = []
    row_groups: list[tuple[Any, list[dict]]] = []

    try:
        for upload in files:
            payload = await upload.read()
            try:
                response, row_group = _prepare_metrocount_file_for_bulk_insert(
                    db=db,
                    request=request,
                    file_name=upload.filename or "",
                    payload=payload,
                    project_ref=project_ref,
                    movement_dir_1=movement_dir_1,
                    movement_dir_2=movement_dir_2,
                    movement_override=movement_override,
                )
            except HTTPException as exc:
                detail = exc.detail
                raise HTTPException(
                    status_code=exc.status_code,
                    detail={
                        "file_name": upload.filename,
                        "error": detail,
                    },
                ) from exc

            responses.append(response)
            if row_group is not None:
                row_groups.append(row_group)

        total_inserted = 0
        if row_groups:
            total_inserted = job_trans_store.insert_mc_txt_transactions_bulk(db, row_groups=row_groups)

        db.commit()
        return MetroCountBulkProcessResponse(
            total_files=len(files),
            processed_files=len(responses),
            total_inserted=total_inserted,
            files=responses,
        )
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("metrocount bulk process failed")
        raise HTTPException(status_code=500, detail=f"MetroCount bulk process failed: {exc}") from exc


@router.post("/existing", response_model=MetroCountExistingCheckResponse)
@limiter.limit(_RL_EXISTING)
async def check_existing_files(
    request: Request,
    payload: MetroCountExistingCheckRequest,
    db: Session = Depends(get_db),
) -> MetroCountExistingCheckResponse:
    del request
    return _check_existing_metrocount_sources(
        db=db,
        file_names=payload.file_names,
        file_hashes=payload.file_hashes,
        project_ref=payload.project_ref,
    )


@router.post("/validate/bulk", response_model=MetroCountPrevalidationResponse)
@limiter.limit(_RL_PROCESS)
async def validate_txt_files_bulk(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
) -> MetroCountPrevalidationResponse:
    del request
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required")

    results: list[MetroCountPrevalidationFile] = []
    for upload in files:
        file_name = upload.filename or ""
        payload = await upload.read()
        suffix = Path(file_name).suffix.lower() or ".txt"

        if not file_name:
            results.append(MetroCountPrevalidationFile(file_name="", kind=None, ok=False, errors=["Missing filename"]))
            continue
        if suffix not in {".txt", ".prn"}:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=["Only .txt or .prn MetroCount files are supported"],
                )
            )
            continue
        filename_error = validate_mc_filename(file_name)
        if filename_error:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=[filename_error],
                )
            )
            continue
        if not payload:
            results.append(MetroCountPrevalidationFile(file_name=file_name, kind=None, ok=False, errors=["Empty file"]))
            continue
        if b"\x00" in payload:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=["Binary/corrupt TXT is not supported"],
                )
            )
            continue
        try:
            payload.decode("utf-8")
        except UnicodeDecodeError:
            results.append(
                MetroCountPrevalidationFile(
                    file_name=file_name,
                    kind=None,
                    ok=False,
                    errors=["TXT must be UTF-8/ASCII readable"],
                )
            )
            continue

        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(payload)
            tmp_path = Path(tmp.name)

        requires_direction_choice = False
        try:
            errors, kind = validate_mc_preupload_file(tmp_path, original_filename=file_name)
            if kind == "volume" and len(errors) == 0:
                parsed = parse_mc_txt_file(tmp_path)
                if parsed:
                    requires_direction_choice = mc_volume_requires_direction_choice(
                        parsed,
                        original_filename=file_name,
                    )
        finally:
            tmp_path.unlink(missing_ok=True)

        results.append(
            MetroCountPrevalidationFile(
                file_name=file_name,
                kind=kind,
                ok=len(errors) == 0,
                errors=errors,
                requires_direction_choice=requires_direction_choice,
            )
        )

    ok_files = sum(1 for row in results if row.ok)
    failed_files = len(results) - ok_files
    return MetroCountPrevalidationResponse(
        total_files=len(results),
        ok_files=ok_files,
        failed_files=failed_files,
        files=results,
    )


@router.post("/process/async", response_model=MetroCountProcessAcceptedResponse, status_code=202)
@limiter.limit(_RL_PROCESS)
async def process_txt_file_async(
    request: Request,
    file: Annotated[UploadFile, File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountProcessAcceptedResponse:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename")
    if Path(file.filename).suffix.lower() not in {".txt", ".prn"}:
        raise HTTPException(status_code=400, detail="Only .txt or .prn MetroCount files are supported")

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="Empty file")
    max_bytes = int(settings.upload_max_file_mb) * 1024 * 1024
    if len(payload) > max_bytes:
        raise HTTPException(status_code=400, detail=f"File exceeds max size of {settings.upload_max_file_mb} MB")
    if b"\x00" in payload:
        raise HTTPException(status_code=400, detail="Binary/corrupt TXT is not supported")
    try:
        payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="TXT must be UTF-8/ASCII readable") from exc
    _validate_metrocount_payload_or_raise(file_name=file.filename, payload=payload)

    content_hash = hashlib.sha256(payload).hexdigest()
    encoded_payload = base64.b64encode(payload).decode("ascii")

    effective_project_ref = _effective_metrocount_project_ref(project_ref)
    correlation_id = getattr(request.state, "correlation_id", "unknown")

    run = create_async_job(
        db,
        job_type=AsyncJobType.METROCOUNT_PROCESS,
        correlation_id=correlation_id,
        idempotency_key=build_idempotency_key(
            AsyncJobType.METROCOUNT_PROCESS,
            {
                "filename": file.filename,
                "project_ref": effective_project_ref,
                "movement_dir_1": movement_dir_1,
                "movement_dir_2": movement_dir_2,
                "movement_override": movement_override,
                "content_hash": content_hash,
            },
        ),
        payload={
            "filename": file.filename,
            "project_ref": effective_project_ref,
            "movement_dir_1": movement_dir_1,
            "movement_dir_2": movement_dir_2,
            "movement_override": movement_override,
            "content_hash": content_hash,
            "content_b64": encoded_payload,
            "file_size_bytes": len(payload),
            "created_by": getattr(request.state, "created_by", None),
        },
        project_ref=effective_project_ref,
        created_by=getattr(request.state, "created_by", None),
    )
    envelope = AsyncJobEnvelope(
        job_id=str(run.trans_id),
        job_type=AsyncJobType.METROCOUNT_PROCESS,
        correlation_id=correlation_id,
        idempotency_key=build_idempotency_key(
            AsyncJobType.METROCOUNT_PROCESS,
            {
                "filename": file.filename,
                "project_ref": effective_project_ref,
                "movement_dir_1": movement_dir_1,
                "movement_dir_2": movement_dir_2,
                "movement_override": movement_override,
                "content_hash": content_hash,
            },
        ),
    )
    try:
        db.commit()
        publish_message(settings.queue_transaction, envelope.model_dump(mode="json"))
    except Exception as exc:
        db.rollback()
        try:
            set_async_job_status(
                db,
                job_id=str(run.trans_id),
                status=AsyncJobStatus.FAILED,
                error=f"Queue unavailable for async processing: {exc}",
                error_stage="enqueue",
                error_code="QUEUE_CONNECTION_ERROR",
            )
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("MetroCount async enqueue failure status update failed")
        logger.exception("MetroCount async enqueue failed")
        raise HTTPException(status_code=503, detail=f"Queue unavailable for async processing: {exc}") from exc

    return MetroCountProcessAcceptedResponse(
        job_id=str(run.trans_id),
        status=AsyncJobStatus.QUEUED,
        queue=settings.queue_transaction,
        request_id=correlation_id,
    )


@router.post("/process/bulk/async", response_model=MetroCountBulkProcessAcceptedResponse, status_code=202)
@limiter.limit(_RL_PROCESS)
async def process_txt_files_bulk_async(
    request: Request,
    files: Annotated[list[UploadFile], File(...)],
    project_ref: Annotated[str | None, Form()] = None,
    movement_dir_1: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_dir_2: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    movement_override: Annotated[Literal["NT", "ST", "ET", "WT"] | None, Form()] = None,
    db: Session = Depends(get_db),
) -> MetroCountBulkProcessAcceptedResponse:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required")

    correlation_id = getattr(request.state, "correlation_id", "unknown")
    accepted: list[MetroCountBulkAcceptedFile] = []
    envelopes: list[AsyncJobEnvelope] = []

    for upload in files:
        file_name = upload.filename or ""
        if not file_name:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name="",
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Missing filename",
                )
            )
            continue
        if Path(file_name).suffix.lower() not in {".txt", ".prn"}:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Only .txt or .prn MetroCount files are supported",
                )
            )
            continue

        payload = await upload.read()
        if not payload:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Empty file",
                )
            )
            continue

        max_bytes = int(settings.upload_max_file_mb) * 1024 * 1024
        if len(payload) > max_bytes:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error=f"File exceeds max size of {settings.upload_max_file_mb} MB",
                )
            )
            continue

        if b"\x00" in payload:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="Binary/corrupt TXT is not supported",
                )
            )
            continue

        try:
            payload.decode("utf-8")
        except UnicodeDecodeError:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error="TXT must be UTF-8/ASCII readable",
                )
            )
            continue

        try:
            _validate_metrocount_payload_or_raise(file_name=file_name, payload=payload)
        except HTTPException as exc:
            accepted.append(
                MetroCountBulkAcceptedFile(
                    file_name=file_name,
                    job_id="",
                    status=AsyncJobStatus.FAILED,
                    error=str(exc.detail),
                )
            )
            continue

        content_hash = hashlib.sha256(payload).hexdigest()
        encoded_payload = base64.b64encode(payload).decode("ascii")

        effective_project_ref = _effective_metrocount_project_ref(project_ref)

        idempotency_key = build_idempotency_key(
            AsyncJobType.METROCOUNT_PROCESS,
            {
                "filename": file_name,
                "project_ref": effective_project_ref,
                "movement_dir_1": movement_dir_1,
                "movement_dir_2": movement_dir_2,
                "movement_override": movement_override,
                "content_hash": content_hash,
            },
        )

        run = create_async_job(
            db,
            job_type=AsyncJobType.METROCOUNT_PROCESS,
            correlation_id=correlation_id,
            idempotency_key=idempotency_key,
            payload={
                "filename": file_name,
                "project_ref": effective_project_ref,
                "movement_dir_1": movement_dir_1,
                "movement_dir_2": movement_dir_2,
                "movement_override": movement_override,
                "content_hash": content_hash,
                "content_b64": encoded_payload,
                "file_size_bytes": len(payload),
                "created_by": getattr(request.state, "created_by", None),
            },
            project_ref=effective_project_ref,
            created_by=getattr(request.state, "created_by", None),
        )
        accepted.append(
            MetroCountBulkAcceptedFile(
                file_name=file_name,
                job_id=str(run.trans_id),
                status=AsyncJobStatus.QUEUED,
            )
        )
        envelopes.append(
            AsyncJobEnvelope(
                job_id=str(run.trans_id),
                job_type=AsyncJobType.METROCOUNT_PROCESS,
                correlation_id=correlation_id,
                idempotency_key=idempotency_key,
            )
        )

    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.exception("MetroCount async bulk job creation failed")
        raise HTTPException(status_code=500, detail=f"MetroCount async bulk job creation failed: {exc}") from exc

    for envelope in envelopes:
        try:
            publish_message(settings.queue_transaction, envelope.model_dump(mode="json"))
        except Exception as exc:
            logger.exception("MetroCount async bulk enqueue failed for %s", envelope.job_id)
            session = get_session_factory()()
            try:
                set_async_job_status(
                    session,
                    job_id=envelope.job_id,
                    status=AsyncJobStatus.FAILED,
                    error=f"Queue unavailable for async processing: {exc}",
                    error_stage="enqueue",
                    error_code="QUEUE_CONNECTION_ERROR",
                )
                session.commit()
            except Exception:
                session.rollback()
                logger.exception("MetroCount async bulk enqueue failure status update failed")
            finally:
                session.close()
            accepted_idx = next((i for i, row in enumerate(accepted) if row.job_id == envelope.job_id), None)
            if accepted_idx is not None:
                accepted[accepted_idx].status = AsyncJobStatus.FAILED
                accepted[accepted_idx].error = f"Queue unavailable for async processing: {exc}"

    queued = sum(1 for row in accepted if row.status == AsyncJobStatus.QUEUED)
    failed = sum(1 for row in accepted if row.status == AsyncJobStatus.FAILED)
    return MetroCountBulkProcessAcceptedResponse(
        total_files=len(files),
        queued_files=queued,
        failed_files=failed,
        queue=settings.queue_transaction,
        request_id=correlation_id,
        files=accepted,
    )