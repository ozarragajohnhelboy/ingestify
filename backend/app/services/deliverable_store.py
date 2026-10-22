"""Parse deliverable files via plugin pipeline → shared dim_job_trans + tbl_deliv_* facts."""

from __future__ import annotations

import hashlib
import json
import uuid
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import exc as sa_exc
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.bt.bt_parse import parse_location_index
from app.count_data.lookups import ensure_deliv_loc_id, ensure_deliv_proj_id, normalize_location_index
from app.deliverable.deliverable_types import ASSET_DELIV_TYPE_NAME, deliverable_type_catalog
from app.deliverable.manual_template_parse import empty_universal_manual_template_error
from app.deliverable.raw_upload_guard import deliverable_raw_upload_error
from app.db import json_dumps_db
from app.ingest.file_roles import classify_file_role, content_type_for, file_ext, is_allowed_deliverable_extension
from app.ingest.loaders.star_schema import DELIVERABLE_SOURCE
from app.ingest.pipeline import get_pipeline
from app.ingest.upload_safety import is_infrastructure_error_message, safe_upload_error
from app.ingest.workbook_images import (
    DEFAULT_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST,
    embedded_image_hash,
    extract_workbook_embedded_images,
    is_workbook_image_candidate,
)
from app.models.db import DelivAsset, DelivJobTrans, DimJobTrans
from app.services.project_identity import parse_project_code
from app.services.unknown_template_email import (
    is_unknown_deliverable_template_error,
    load_email_config_safe,
    notify_unknown_template_job_rows,
    queue_unknown_template_notices,
)

DELIVERABLE_TYPE_NAMES = tuple(item["deliv_type_name"] for item in deliverable_type_catalog())

# Large NYCDOT Bikes/Peds workbooks can spend minutes rescanning OOXML images.
_EMBEDDED_IMAGE_BUDGET_SEC = 45

# Hard caps for queue validation — wrong study types must fail fast, not thrash the host.
_DETECT_MAX_FILE_BYTES = 50 * 1024 * 1024
_DETECT_FILE_TIMEOUT_SEC = 120
_DETECT_FILE_TIMEOUT_MAX_SEC = 300
# Below this, a ranked parser is unlikely to produce usable count rows → supporting file.
_USABLE_COUNT_CONFIDENCE = 0.5

UNKNOWN_DELIVERABLE_PARSE_ERROR = (
    "This deliverable template is unknown and has no parser. "
    "Your upload was recorded, and the template will be processed and added once validated."
)


def uploaded_file_name(filename: str | None) -> str:
    parts = [part for part in str(filename or "").replace("\\", "/").split("/") if part]
    return parts[-1] if parts else "unknown"


def parse_failed_deliverable_log_form(
    filenames_raw: str,
    errors_raw: str = "",
) -> tuple[list[str], list[str]]:
    """Pair logged filenames with the parser error that produced each row."""

    def _parse_json_list(raw: str) -> list[Any]:
        text_value = (raw or "").strip()
        if not text_value:
            return []
        try:
            parsed = json.loads(text_value)
        except json.JSONDecodeError:
            return [text_value]
        if isinstance(parsed, list):
            return parsed
        if isinstance(parsed, str) and parsed.strip():
            return [parsed]
        return []

    filenames_parsed = _parse_json_list(filenames_raw)
    if filenames_parsed and all(isinstance(item, dict) for item in filenames_parsed):
        names: list[str] = []
        errors: list[str] = []
        for item in filenames_parsed:
            name = str(item.get("filename") or item.get("name") or "").strip()
            if not name:
                continue
            names.append(name)
            errors.append(str(item.get("error") or ""))
        return names, errors

    names = [str(item).strip() for item in filenames_parsed if str(item or "").strip()]
    errors = [str(item or "") for item in _parse_json_list(errors_raw)]
    if len(errors) < len(names):
        errors.extend([""] * (len(names) - len(errors)))
    return names, errors[: len(names)]


def log_failed_deliverable_file(
    db: Session,
    *,
    filename: str,
    created_by: str | None,
    error: str | None = None,
    notify_unknown_template: bool = False,
) -> dict[str, str] | None:
    """One failed deliverable fact for a file that failed or matched no parser.

    The fact payload stays the original status/type/filename record. Email is sent
    after that row is committed, and only for an unknown template while the
    feature flag is on.
    """
    name = uploaded_file_name(filename)
    job_txn_id = uuid.uuid4()
    parent = DimJobTrans(
        trans_id=uuid.uuid4(),
        trans_type="source_file",
        source=DELIVERABLE_SOURCE,
        file_name=name,
        created_by=created_by,
        payload={"status": "failed", "type": "deliverable", "filename": name},
    )
    db.add(parent)
    db.flush()
    db.add(
        DelivJobTrans(
            job_txn_id=job_txn_id,
            trans_id=parent.trans_id,
            loc_id=None,
            interval_start=None,
            payload=json_dumps_db({"status": "failed", "type": "deliverable", "filename": name}),
            created_by=created_by,
        )
    )
    db.flush()
    if notify_unknown_template and is_unknown_deliverable_template_error(error):
        return {
            "job_txn_id": str(job_txn_id),
            "filename": name,
            "created_by": created_by or "",
            "detail": str(error or "")[:300],
        }
    return None


def log_failed_deliverable_files(
    db: Session,
    *,
    filenames: list[str],
    created_by: str | None,
    errors: list[str] | None = None,
) -> list[dict[str, str]]:
    try:
        notify = load_email_config_safe().should_notify
    except Exception:
        notify = False
    error_list = list(errors or [])
    notices: list[dict[str, str]] = []
    for index, filename in enumerate(filenames):
        if not str(filename or "").strip():
            continue
        error = error_list[index] if index < len(error_list) else None
        if error is not None:
            error = str(error)[:2000]
        notice = log_failed_deliverable_file(
            db,
            filename=filename,
            created_by=created_by,
            error=error,
            notify_unknown_template=notify,
        )
        if notice:
            notices.append(notice)
    return notices


def _resolve_embedded_image_upload_options(
    *,
    save_worksheet_embedded_images: bool | None,
    embedded_image_worksheet_blacklist: list[str] | None,
) -> tuple[bool, list[str]]:
    from app.config import get_settings

    settings = get_settings()
    enabled = (
        save_worksheet_embedded_images
        if save_worksheet_embedded_images is not None
        else settings.deliverable_save_worksheet_embedded_images
    )
    blacklist = (
        embedded_image_worksheet_blacklist
        if embedded_image_worksheet_blacklist is not None
        else list(DEFAULT_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST)
    )
    return enabled, blacklist


def _detect_timeout_for_payload(payload: bytes) -> float:
    """Scale detect timeout for padded NYCDOT Bikes/Peds workbooks and large files."""
    size_mb = len(payload) / (1024 * 1024)
    extra = max(0.0, size_mb - 5.0) * 12.0
    return min(_DETECT_FILE_TIMEOUT_MAX_SEC, _DETECT_FILE_TIMEOUT_SEC + extra)

# When the UI study type maps to one parser, try related parsers too (same file family).
# legacy_parse_adapter is never used as an automatic fallback.
_EXTRACTOR_HINT_ALIASES: dict[str, list[str]] = {
    "contract_upload_bikes": ["contract_upload_bikes", "bikes_peds_modes"],
    "bikes_peds_modes": ["bikes_peds_modes", "contract_upload_bikes"],
    "prn_lane_volume": ["prn_fixed_width", "prn_lane_volume"],
    "prn_class_fhwa13": ["prn_fixed_width", "prn_class_fhwa13"],
    "prn_atr_15min": ["prn_fixed_width", "prn_atr_15min"],
    "nds_adt_speed": [
        "nds_adt_speed",
        "nyc_vehicle_class",
        "class_channel_wide",
        "atr_volume_channel",
    ],
    "class_channel_wide": ["class_channel_wide", "nds_adt_speed", "nds_class_bins"],
    "atr_volume_channel": ["atr_volume_channel", "atr_volume", "nds_adt_speed"],
    "atr_speed": ["nds_adt_speed", "atr_speed", "nds_speed_bin_15min", "atr_speed_bins"],
    "nds_speed_bin_15min": ["nds_adt_speed", "nds_speed_bin_15min", "atr_speed", "atr_speed_bins"],
    "parking_osp": ["parking_occupancy_zone", "parking_osp", "parking_osp_hourly"],
    "parking_occupancy_zone": ["parking_occupancy_zone", "parking_osp", "parking_osp_hourly"],
    "nds_screenline_bikes_peds": ["nds_screenline_bikes_peds"],
    "traffix_tmc": ["legacy_parse_adapter", "traffix_tmc"],
    "legacy_parse_adapter": ["legacy_parse_adapter"],
}


def _extractor_hints_for_parser(parser_id: str | None) -> list[str] | None:
    needle = str(parser_id or "").strip()
    if not needle:
        return None
    aliases = _EXTRACTOR_HINT_ALIASES.get(needle)
    if aliases:
        return aliases
    return [needle]


def _expand_extractor_hints(hint_parser: str | list | None) -> list[str] | None:
    """Expand one file's hint: a parser id or a list of parser ids for a study group."""
    if hint_parser is None:
        return None
    if isinstance(hint_parser, list):
        expanded: list[str] = []
        seen: set[str] = set()
        for item in hint_parser:
            part = _extractor_hints_for_parser(str(item or "").strip() or None)
            if not part:
                continue
            for parser_id in part:
                if parser_id in seen:
                    continue
                seen.add(parser_id)
                expanded.append(parser_id)
        return expanded or None
    return _extractor_hints_for_parser(str(hint_parser or "").strip() or None)


def _supporting_file_detect_row(
    *,
    name: str,
    payload: bytes,
    file_hash: str,
    existing_count: int,
    project_code: str | None,
    confidence: float = 0.0,
    detect_note: str | None = None,
    candidates: list | None = None,
) -> dict[str, Any]:
    row = {
        "ok": True,
        "uploaded_filename": name,
        "size_bytes": len(payload),
        "file_role": "asset",
        "deliv_type_name": ASSET_DELIV_TYPE_NAME,
        "parsed_format": file_ext(name) or "asset",
        "extractor_id": "project_asset",
        "confidence": confidence,
        "file_hash_sha256": file_hash or None,
        "existing_count": existing_count,
        "is_previously_uploaded": existing_count > 0,
        "project_code": parse_project_code(project_code or name),
    }
    if detect_note:
        row["detect_note"] = detect_note
    if candidates:
        row["candidates"] = candidates
    return row


def _primary_detect_row(
    *,
    name: str,
    payload: bytes,
    file_hash: str,
    existing_count: int,
    project_code: str | None,
    detected: dict[str, Any],
) -> dict[str, Any]:
    row = {
        "ok": True,
        "uploaded_filename": name,
        "size_bytes": len(payload),
        "file_role": "primary",
        "deliv_type_name": detected.get("deliv_type_name"),
        "parsed_format": detected.get("parsed_format") or file_ext(name) or "unknown",
        "extractor_id": detected.get("extractor_id"),
        "confidence": detected.get("confidence"),
        "file_hash_sha256": file_hash or None,
        "existing_count": existing_count,
        "is_previously_uploaded": existing_count > 0,
        "project_code": parse_project_code(project_code or name),
    }
    candidates = detected.get("candidates")
    if candidates:
        row["candidates"] = candidates
    return row


def _is_usable_count_detect(detected: dict[str, Any] | None) -> bool:
    if not detected or not detected.get("ok"):
        return False
    extractor_id = str(detected.get("extractor_id") or "").strip()
    if not extractor_id or extractor_id == "project_asset":
        return False
    try:
        confidence = float(detected.get("confidence") or 0.0)
    except (TypeError, ValueError):
        confidence = 0.0
    return confidence >= _USABLE_COUNT_CONFIDENCE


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
    project_code_hint: str | None = None,
) -> dict[str, Any]:
    if resolved_location and not str(row.get("location_index") or "").strip():
        row["location_index"] = resolved_location
    if scope_proj_id and not row.get("project_id"):
        row["project_id"] = str(scope_proj_id)
    if scope_loc_id and not row.get("loc_id"):
        row["loc_id"] = str(scope_loc_id)
    if project_code_hint and not row.get("project_code"):
        row["project_code"] = parse_project_code(project_code_hint)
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
    extractor_hints: list[str | list[str] | None] | None = None,
    fallback_as_supporting_file: bool | None = None,
) -> list[dict[str, Any]]:
    """Infer parser/type metadata for the upload queue. DB is optional (hash lookup only).

    Designed to fail fast on mismatches: no parallel workbook loads, no full-file
    legacy reparse, and a hard per-file timeout so wrong study types cannot thrash
    CPU/memory/disk.
    """
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout

    from app.config import get_settings

    allow_supporting_fallback = (
        fallback_as_supporting_file
        if fallback_as_supporting_file is not None
        else get_settings().deliverable_fallback_as_supporting_file
    )

    pipeline = get_pipeline(reload=False)

    def _reject_unparsed_detect_row(
        name: str,
        payload: bytes,
        *,
        file_hash: str = "",
        existing_count: int = 0,
        project_code_hint: str | None = None,
        error: str | None = None,
        detect_note: str | None = None,
        candidates: list | None = None,
    ) -> dict[str, Any]:
        row: dict[str, Any] = {
            "uploaded_filename": name,
            "size_bytes": len(payload),
            "ok": False,
            "file_role": "primary",
            "deliv_type_name": None,
            "parsed_format": file_ext(name) or "unknown",
            "extractor_id": None,
            "file_hash_sha256": file_hash or None,
            "existing_count": existing_count,
            "is_previously_uploaded": existing_count > 0,
            "project_code": parse_project_code(project_code_hint or name),
            "error": error or UNKNOWN_DELIVERABLE_PARSE_ERROR,
        }
        if detect_note:
            row["detect_note"] = detect_note
        if candidates:
            row["candidates"] = candidates
        return row

    def _detect_one(index: int, filename: str, payload: bytes) -> dict[str, Any]:
        name = str(filename or "").strip()
        if not name:
            return {"uploaded_filename": "", "size_bytes": len(payload), "ok": False, "error": "Missing filename."}
        if len(payload) > _DETECT_MAX_FILE_BYTES:
            return {
                "uploaded_filename": name,
                "size_bytes": len(payload),
                "ok": False,
                "file_role": "primary",
                "error": (
                    f"File exceeds detect size limit "
                    f"({_DETECT_MAX_FILE_BYTES // (1024 * 1024)} MB). "
                    "Choose the correct study type and upload directly, or split the file."
                ),
            }
        if not is_allowed_deliverable_extension(name):
            return _reject_unparsed_detect_row(
                name,
                payload,
                error=f"{name}: file type is not allowed for deliverable upload.",
                project_code_hint=project_code,
            )
        # Hash only when a DB session is available for duplicate lookup.
        file_hash = _file_sha256_hex(payload) if db is not None else ""
        raw_err = deliverable_raw_upload_error(name, payload)
        if raw_err:
            return _reject_unparsed_detect_row(
                name,
                payload,
                file_hash=file_hash,
                existing_count=0,
                project_code_hint=project_code,
                error=raw_err,
            )
        empty_template_err = empty_universal_manual_template_error(name, payload)
        if empty_template_err:
            return _reject_unparsed_detect_row(
                name,
                payload,
                file_hash=file_hash,
                existing_count=0,
                project_code_hint=project_code,
                error=empty_template_err,
            )
        existing_count = _existing_hash_count(db, file_hash) if db is not None and file_hash else 0
        hint_parser = extractor_hints[index] if extractor_hints and index < len(extractor_hints) else None
        # Study types that store worksheets as supporting files (no count extraction).
        hint_values = hint_parser if isinstance(hint_parser, list) else [hint_parser]
        if any(str(value or "").strip() == "project_asset" for value in hint_values):
            if not allow_supporting_fallback:
                return _reject_unparsed_detect_row(
                    name,
                    payload,
                    file_hash=file_hash,
                    existing_count=existing_count,
                    project_code_hint=project_code,
                )
            return _supporting_file_detect_row(
                name=name,
                payload=payload,
                file_hash=file_hash,
                existing_count=existing_count,
                project_code=project_code,
                confidence=1.0,
            )
        role = classify_file_role(name)
        if role == "asset":
            if not allow_supporting_fallback:
                return _reject_unparsed_detect_row(
                    name,
                    payload,
                    file_hash=file_hash,
                    existing_count=existing_count,
                    project_code_hint=project_code,
                )
            return _supporting_file_detect_row(
                name=name,
                payload=payload,
                file_hash=file_hash,
                existing_count=existing_count,
                project_code=project_code,
                confidence=1.0,
            )
        try:
            workbook = pipeline.read(name, payload, detect_only=True)
            hints = _expand_extractor_hints(hint_parser)
            detected: dict[str, Any] | None = None
            if hints:
                # Strict study-group check first.
                detected = pipeline.detect(workbook, extractor_hints=hints, strict_hints=True)
                if not _is_usable_count_detect(detected):
                    # Nearest parser across the catalog (full rank — not the capped fast path).
                    nearest = pipeline.detect(workbook)
                    if _is_usable_count_detect(nearest):
                        detected = nearest
                    elif nearest and nearest.get("candidates"):
                        # Keep weak candidates for UI context, but demote to supporting file.
                        detected = {
                            "ok": False,
                            "error": nearest.get("error")
                            or "No parser matched with usable confidence.",
                            "candidates": nearest.get("candidates"),
                            "confidence": nearest.get("confidence") or 0.0,
                        }
                    else:
                        detected = detected if detected else nearest
            else:
                # Unhinted / auto-detect: try the capped fast path first, then full
                # rank. The workbook is already detect-capped / content-trimmed in
                # memory, so full rank is cheap — unlike re-opening the original
                # padded Excel (which can be hundreds of MB of empty cells).
                detected = pipeline.detect(workbook, fast_rank=True)
                if not _is_usable_count_detect(detected):
                    nearest = pipeline.detect(workbook)
                    detected = nearest if _is_usable_count_detect(nearest) else (nearest or detected)
            # Drop references promptly so large sheet matrices can be GC'd.
            del workbook
            if not _is_usable_count_detect(detected):
                conf = 0.0
                try:
                    conf = float((detected or {}).get("confidence") or 0.0)
                except (TypeError, ValueError):
                    conf = 0.0
                note = (detected or {}).get("error") or "No parser matched this file."
                if conf > 0:
                    note = (
                        f"{note} Best confidence {conf:.0%} is too low to store count data."
                    )
                if not allow_supporting_fallback:
                    return _reject_unparsed_detect_row(
                        name,
                        payload,
                        file_hash=file_hash,
                        existing_count=existing_count,
                        project_code_hint=project_code,
                        detect_note=note,
                        candidates=(detected or {}).get("candidates"),
                    )
                return _supporting_file_detect_row(
                    name=name,
                    payload=payload,
                    file_hash=file_hash,
                    existing_count=existing_count,
                    project_code=project_code,
                    confidence=conf,
                    detect_note=f"{note} Treating as supporting file.",
                    candidates=(detected or {}).get("candidates"),
                )
            return _primary_detect_row(
                name=name,
                payload=payload,
                file_hash=file_hash,
                existing_count=existing_count,
                project_code=project_code,
                detected=detected or {},
            )
        except Exception as exc:
            return {
                "uploaded_filename": name,
                "size_bytes": len(payload),
                "ok": False,
                "file_role": "primary",
                "deliv_type_name": None,
                "parsed_format": file_ext(name) or "unknown",
                "extractor_id": None,
                "detect_note": safe_upload_error(exc),
                "file_hash_sha256": file_hash or None,
                "existing_count": existing_count,
                "is_previously_uploaded": existing_count > 0,
                "project_code": parse_project_code(project_code or name),
                "error": safe_upload_error(exc),
            }

    results: list[dict[str, Any]] = []
    # Sequential + per-file timeout — parallel openpyxl loads were exhausting memory
    # when users picked the wrong study type and validation fell through.
    with ThreadPoolExecutor(max_workers=1) as pool:
        for index, (filename, payload) in enumerate(files):
            detect_timeout = _detect_timeout_for_payload(payload)
            future = pool.submit(_detect_one, index, filename, payload)
            try:
                results.append(future.result(timeout=detect_timeout))
            except FuturesTimeout:
                future.cancel()
                results.append(
                    {
                        "uploaded_filename": str(filename or "").strip(),
                        "size_bytes": len(payload),
                        "ok": False,
                        "file_role": "primary",
                        "deliv_type_name": None,
                        "extractor_id": None,
                        "error": (
                            f"Study-type validation timed out after {int(detect_timeout)}s. "
                            "Large NYCDOT templates can take several minutes — try again or "
                            "choose the study type manually and upload directly."
                        ),
                    }
                )
            except Exception as exc:
                results.append(
                    {
                        "uploaded_filename": str(filename or "").strip(),
                        "size_bytes": len(payload),
                        "ok": False,
                        "file_role": "primary",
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
    allow_duplicate_reingest: bool = False,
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
    existing = None if allow_duplicate_reingest else db.scalars(dup_query.limit(1)).first()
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


def _extract_workbook_embedded_images_with_budget(
    filename: str,
    payload: bytes,
    *,
    worksheet_names: list[str] | None = None,
    skip_worksheet_names: list[str] | None = None,
) -> tuple[list[Any], list[str]]:
    """Extract embedded worksheet images with a hard time budget."""
    if not is_workbook_image_candidate(filename, payload):
        return [], []

    from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                extract_workbook_embedded_images,
                filename,
                payload,
                worksheet_names=worksheet_names,
                skip_worksheet_names=skip_worksheet_names,
            )
            try:
                return future.result(timeout=_EMBEDDED_IMAGE_BUDGET_SEC), []
            except FuturesTimeout:
                future.cancel()
                return [], [f"Embedded image extraction timed out after {_EMBEDDED_IMAGE_BUDGET_SEC}s."]
    except Exception as exc:
        return [], [safe_upload_error(exc)]


def _should_persist_workbook_embedded_images(
    filename: str,
    payload: bytes,
    *,
    save_worksheet_embedded_images: bool = True,
) -> bool:
    """True for tabular deliverable workbooks — not standalone asset/supporting uploads."""
    return save_worksheet_embedded_images and is_workbook_image_candidate(filename, payload)


def _link_embedded_assets_to_ingest(
    db: Session,
    embedded_assets: list[dict[str, Any]],
    ingest_id: str | uuid.UUID | None,
) -> None:
    """Attach saved embedded images to the primary ingest row once parsing succeeds."""
    if not ingest_id:
        return
    try:
        ingest_uuid = ingest_id if isinstance(ingest_id, uuid.UUID) else uuid.UUID(str(ingest_id))
    except (TypeError, ValueError):
        return

    for asset_row in embedded_assets:
        if not asset_row.get("ok"):
            continue
        supplemental_id = asset_row.get("supplemental_id")
        if not supplemental_id:
            continue
        try:
            asset_uuid = uuid.UUID(str(supplemental_id))
        except (TypeError, ValueError):
            continue
        asset = db.get(DelivAsset, asset_uuid)
        if asset is not None:
            asset.trans_id = ingest_uuid
    db.flush()


def persist_workbook_embedded_images_before_parse(
    db: Session,
    *,
    parent_trans_id: str | uuid.UUID | None,
    project_code: str | None,
    source_filename: str,
    workbook_payload: bytes,
    created_by: str | None,
    worksheet_names: list[str] | None = None,
    skip_worksheet_names: list[str] | None = None,
    save_worksheet_embedded_images: bool = True,
    allow_duplicate_reingest: bool = False,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Save worksheet-embedded images to tbl_deliv_assets before count parsing."""
    if not _should_persist_workbook_embedded_images(
        source_filename,
        workbook_payload,
        save_worksheet_embedded_images=save_worksheet_embedded_images,
    ):
        return [], []

    images, errors = _extract_workbook_embedded_images_with_budget(
        source_filename,
        workbook_payload,
        worksheet_names=worksheet_names,
        skip_worksheet_names=skip_worksheet_names,
    )
    if not images:
        return [], errors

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
            allow_duplicate_reingest=allow_duplicate_reingest,
        )
        if row.get("ok"):
            row["deliv_type_name"] = ASSET_DELIV_TYPE_NAME
            row["embedded"] = True
            row["source_sheet"] = image.sheet_name
        results.append(row)
    return results, errors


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
    """Best-effort embedded image save — never fail the parent deliverable upload."""
    embedded_assets, errors = persist_workbook_embedded_images_before_parse(
        db,
        parent_trans_id=parent_trans_id,
        project_code=project_code,
        source_filename=filename,
        workbook_payload=payload,
        created_by=created_by,
    )
    if embedded_assets:
        _append_embedded_asset_summary(row, embedded_assets)
    if errors:
        existing = row.get("embedded_asset_errors") or []
        row["embedded_asset_errors"] = [*existing, *errors]


def _apply_embedded_asset_results_to_row(
    row: dict[str, Any],
    embedded_assets: list[dict[str, Any]],
    errors: list[str] | None = None,
) -> None:
    if embedded_assets:
        _append_embedded_asset_summary(row, embedded_assets)
    if errors:
        existing = row.get("embedded_asset_errors") or []
        row["embedded_asset_errors"] = [*existing, *errors]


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
    allow_duplicate_reingest: bool = False,
) -> list[dict[str, Any]]:
    """Persist worksheet-embedded images from a deliverable workbook as tbl_deliv_assets rows."""
    results, errors = persist_workbook_embedded_images_before_parse(
        db,
        parent_trans_id=parent_trans_id,
        project_code=project_code,
        source_filename=source_filename,
        workbook_payload=workbook_payload,
        created_by=created_by,
        worksheet_names=worksheet_names,
        allow_duplicate_reingest=allow_duplicate_reingest,
    )
    if errors and not results:
        return [{"ok": False, "error": errors[0]}]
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


def _release_file_savepoint(savepoint, *, commit: bool) -> None:
    """Release per-file SAVEPOINT; star_schema may session.commit() mid-load (Rust COPY FK)."""
    try:
        if not savepoint.is_active:
            return
        if commit:
            savepoint.commit()
        else:
            savepoint.rollback()
    except sa_exc.ResourceClosedError:
        return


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
    fallback_as_supporting_file: bool | None = None,
    allow_duplicate_reingest: bool = False,
    save_worksheet_embedded_images: bool | None = None,
    embedded_image_worksheet_blacklist: list[str] | None = None,
    **_ignored: Any,
) -> list[dict[str, Any]]:
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")

    from app.config import get_settings

    allow_supporting_fallback = (
        fallback_as_supporting_file
        if fallback_as_supporting_file is not None
        else get_settings().deliverable_fallback_as_supporting_file
    )
    save_embedded_images, embedded_image_skip_names = _resolve_embedded_image_upload_options(
        save_worksheet_embedded_images=save_worksheet_embedded_images,
        embedded_image_worksheet_blacklist=embedded_image_worksheet_blacklist,
    )

    pipeline = get_pipeline(reload=True)
    primary_jobs: list[tuple[int, str, bytes, str | None, str | None, str | None, str | None, list[str] | None]] = []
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
        extractor_hint = str(override.get("extractor_id") or override.get("parser_id") or "").strip() or None
        store_as_asset = (
            bool(override.get("store_as_asset"))
            or str(override.get("file_role") or "").strip().lower() == "asset"
            or extractor_hint == "project_asset"
        )

        role = classify_file_role(filename)
        if role == "asset":
            asset_jobs.append((index, filename, payload, file_project, file_location))
            continue
        if store_as_asset:
            if not allow_supporting_fallback:
                results_by_index[index] = _upload_failure_row(
                    filename,
                    payload,
                    UNKNOWN_DELIVERABLE_PARSE_ERROR,
                    file_role="primary",
                    request_id=request_id,
                )
                continue
            asset_jobs.append((index, filename, payload, file_project, file_location))
            continue
        raw_err = deliverable_raw_upload_error(filename, payload)
        if raw_err:
            results_by_index[index] = _upload_failure_row(
                filename,
                payload,
                raw_err,
                file_role="primary",
                request_id=request_id,
            )
            continue
        empty_template_err = empty_universal_manual_template_error(filename, payload)
        if empty_template_err:
            results_by_index[index] = _upload_failure_row(
                filename,
                payload,
                empty_template_err,
                file_role="primary",
                request_id=request_id,
            )
            continue
        hints = _extractor_hints_for_parser(extractor_hint)
        primary_jobs.append(
            (index, filename, payload, type_override, file_project, file_location, file_movement, hints)
        )

    primary_results: list[dict[str, Any]] = []
    for index, filename, payload, override, file_project, file_location, file_movement, hints in primary_jobs:
        savepoint = db.begin_nested()
        try:
            scope_proj_id, scope_loc_id, resolved_location = _ensure_upload_scope(
                db,
                project_code=file_project,
                location_index=file_location,
                created_by=created_by,
            )
            embedded_parent_id = _pick_parent_ingest_id(
                filename=filename,
                primary_results=primary_results,
                parent_trans_id=parent_trans_id,
            )
            embedded_assets: list[dict[str, Any]] = []
            embedded_errors: list[str] = []
            if _should_persist_workbook_embedded_images(
                filename,
                payload,
                save_worksheet_embedded_images=save_embedded_images,
            ):
                embedded_assets, embedded_errors = persist_workbook_embedded_images_before_parse(
                    db,
                    parent_trans_id=embedded_parent_id,
                    project_code=file_project,
                    source_filename=filename,
                    workbook_payload=payload,
                    created_by=created_by,
                    skip_worksheet_names=embedded_image_skip_names,
                    save_worksheet_embedded_images=save_embedded_images,
                    allow_duplicate_reingest=allow_duplicate_reingest,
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
                extractor_hints=hints,
                allow_duplicate_reingest=allow_duplicate_reingest,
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
                    project_code_hint=file_project,
                )
                _link_embedded_assets_to_ingest(db, embedded_assets, row.get("ingest_id"))
                _apply_embedded_asset_results_to_row(row, embedded_assets, embedded_errors)
                results_by_index[index] = row
                primary_results.append(row)
                _release_file_savepoint(savepoint, commit=True)
                continue

            if not allow_supporting_fallback:
                fail_error = result.error or UNKNOWN_DELIVERABLE_PARSE_ERROR
                fail_row = _upload_failure_row(
                    filename,
                    payload,
                    fail_error,
                    file_role="primary",
                    request_id=request_id,
                )
                fail_row = _apply_upload_scope_to_row(
                    fail_row,
                    scope_proj_id=scope_proj_id,
                    scope_loc_id=scope_loc_id,
                    resolved_location=resolved_location,
                    project_code_hint=file_project,
                )
                results_by_index[index] = fail_row
                _release_file_savepoint(savepoint, commit=False)
                continue

            # No matching extractor — store as supporting file (including xlsx/csv/prn).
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
                allow_duplicate_reingest=allow_duplicate_reingest,
            )
            asset_row["request_id"] = request_id
            asset_row["file_role"] = "asset"
            if asset_row.get("ok"):
                asset_row["deliv_type_name"] = ASSET_DELIV_TYPE_NAME
                asset_row["etl_status"] = asset_row.get("etl_status") or "stored"
                asset_row["etl_message"] = (
                    asset_row.get("etl_message")
                    or result.error
                    or "Stored as supporting file (no parser matched this file)."
                )
                _link_embedded_assets_to_ingest(
                    db,
                    embedded_assets,
                    asset_row.get("ingest_id") or parent_id,
                )
                _apply_embedded_asset_results_to_row(asset_row, embedded_assets, embedded_errors)
            asset_row = _apply_upload_scope_to_row(
                asset_row,
                scope_proj_id=scope_proj_id,
                scope_loc_id=scope_loc_id,
                resolved_location=resolved_location,
                project_code_hint=file_project,
            )
            results_by_index[index] = asset_row
            if asset_row.get("ok"):
                _release_file_savepoint(savepoint, commit=True)
            else:
                _release_file_savepoint(savepoint, commit=False)
        except Exception as exc:
            _release_file_savepoint(savepoint, commit=False)
            fail_error = safe_upload_error(exc)
            results_by_index[index] = _upload_failure_row(
                filename,
                payload,
                fail_error,
                file_role="primary",
                request_id=request_id,
            )

    for index, filename, payload, file_project, file_location in asset_jobs:
        savepoint = db.begin_nested()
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
            embedded_assets: list[dict[str, Any]] = []
            embedded_errors: list[str] = []
            if _should_persist_workbook_embedded_images(
                filename,
                payload,
                save_worksheet_embedded_images=save_embedded_images,
            ):
                embedded_assets, embedded_errors = persist_workbook_embedded_images_before_parse(
                    db,
                    parent_trans_id=parent_id,
                    project_code=file_project,
                    source_filename=filename,
                    workbook_payload=payload,
                    created_by=created_by,
                    skip_worksheet_names=embedded_image_skip_names,
                    save_worksheet_embedded_images=save_embedded_images,
                    allow_duplicate_reingest=allow_duplicate_reingest,
                )
            row = register_supplemental_file(
                db,
                parent_trans_id=parent_id,
                project_code=file_project,
                filename=filename,
                payload=payload,
                created_by=created_by,
                allow_duplicate_reingest=allow_duplicate_reingest,
            )
            row["request_id"] = request_id
            row["file_role"] = "asset"
            if row.get("ok"):
                row["deliv_type_name"] = ASSET_DELIV_TYPE_NAME
                _link_embedded_assets_to_ingest(
                    db,
                    embedded_assets,
                    row.get("ingest_id") or parent_id,
                )
                _apply_embedded_asset_results_to_row(row, embedded_assets, embedded_errors)
            row = _apply_upload_scope_to_row(
                row,
                scope_proj_id=scope_proj_id,
                scope_loc_id=scope_loc_id,
                resolved_location=resolved_location,
                project_code_hint=file_project,
            )
            results_by_index[index] = row
            if row.get("ok"):
                _release_file_savepoint(savepoint, commit=True)
            else:
                _release_file_savepoint(savepoint, commit=False)
        except Exception as exc:
            _release_file_savepoint(savepoint, commit=False)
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
    failed_rows = [
        row
        for row in results
        if not row.get("ok") and str(row.get("uploaded_filename") or "").strip()
    ]
    notices: list[dict[str, str]] = []
    if failed_rows:
        notices = log_failed_deliverable_files(
            db,
            filenames=[str(row.get("uploaded_filename") or "") for row in failed_rows],
            created_by=created_by,
            errors=[str(row.get("error") or "") for row in failed_rows],
        )
    queue_unknown_template_notices(db, notices)
    if not any(row.get("ok") for row in results):
        failed = [row for row in results if not row.get("ok")]
        message = failed[0].get("error") if failed else "No deliverable rows were saved."
        status = (
            503
            if any(is_infrastructure_error_message(row.get("error")) for row in failed)
            else 400
        )
        if failed_rows:
            db.commit()
            notify_unknown_template_job_rows(notices)
        raise HTTPException(status_code=status, detail=message)

    db.commit()
    notify_unknown_template_job_rows(notices)
    return results
