from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from google.api_core.exceptions import NotFound
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db, get_session_factory
from app.rate_limit import limiter
from app.config import get_settings
from app.services.gcs_client import get_gcs_client
from app.trj.trj_parse import validate_trj_payload_schema
from app.trj.trj_validate import (
    check_existing_trj_uploads,
    fetch_alg_report_intervals,
    fetch_saved_alg_report_intervals,
    save_alg_report_intervals,
    fetch_trj_analytics_rows,
    validate_latest_trj_job_trans,
)
from app.trj.alg_export import (
    build_alg_class_report,
    build_alg_volume_report,
)
from app.trj.trj_export import (
    build_trj_class_report,
    build_trj_modified_volume_report,
    build_trj_speed_report,
    build_trj_volume_report,
)
from app.trj.trj_jobs import (
    build_trj_source_prefix,
    find_trj_blobs,
    load_trj_payload_from_blob,
    no_trj_files_message,
    trj_blobs_exist,
)
from app.trj.trj_identity import validate_optional_trj_identifier, validate_trj_identifier
from app.services.ad_identity import resolve_request_created_by
from app.text_chars import normalize_created_by
from app.trj.ingestify.jobs import ingest_trj_files_async
from app.trj.trj_folder_locations import location_folder_under_prefix
from app.trj.trj_stream import iter_trj_ingest_ndjson, put_ingest_failure

router = APIRouter(prefix="/api/trj-ingest", tags=["trj-ingest"])
logger = logging.getLogger(__name__)

settings = get_settings()
_RL_TRJ_INGEST = f"{settings.rate_limit_multipart_per_min}/minute"

"""
Description: Request body model for the TRJ ingest endpoint.

    This defines the required values that the frontend must send when
    requesting TRJ files to be ingested into the database.

Input:
    project_id: The project ID entered by the user.
    location_id: The location/custom ID entered by the user.
    source_prefix: Optional custom GCS source prefix. If not provided,
    the backend will build the source prefix automatically.

Output: A validated request object used by the TRJ ingest endpoint.
"""
class TrjIngestRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    location_ids: list[str] | None = None
    source_prefix: str | None = None
    source_prefixes: list[str] | None = None
    # Opt-in only: requesting "rust" still requires the server-side Rust
    # sidecar to be enabled and available (TRJ_RUST_INGEST_ENABLED /
    # RUST_INGEST_BIN). Any other value, or omission, uses the existing
    # Python pipeline — see app/trj/ingestify/rust_bridge.py.
    engine: str | None = None
    skip_object_names: list[str] | None = None


class TrjExistingMatch(BaseModel):
    run_trans_id: str
    created_at: str | None = None
    project_id: str | None = None
    location_id: str | None = None
    source_prefix: str | None = None
    matched_by: str | None = None


class TrjExistingCheckRequest(BaseModel):
    project_id: str | None = None
    location_id: str | None = None
    source_prefix: str | None = None
    source_prefixes: list[str] | None = None


class TrjExistingCheckResponse(BaseModel):
    exists: bool
    matches: list[TrjExistingMatch] = Field(default_factory=list)
    request_id: str | None = None

"""
Description: Response model returned by the TRJ ingest endpoint.
    This defines the final response sent back to the frontend after
    TRJ ingestion finishes, fails validation, or skips duplicate files.

Input:
    success: Whether the ingestion request completed successfully.
    project_id: The project ID used for ingestion.
    location_id: The location/custom ID used for ingestion.
    bucket: The GCS bucket where the TRJ files were found.
    source_prefix: The GCS prefix searched for TRJ files.
    trj_file_count: Number of new TRJ files ingested.
    trajectory_count: Number of trajectory rows processed.
    ingested_objects: List of GCS object names that were ingested.
    skipped_file_count: Number of TRJ files skipped because they were already processed.
    skipped_objects: List of skipped GCS object names.
    total_detected_trj_file_count: Total TRJ files found under the source prefix.
    run_id: Database ID of the TRJ ingest run.
    run_trans_id: Transaction ID of the TRJ ingest run.
    message: Human-readable result message.

Output: A structured API response returned to the frontend.
"""
class TrjIngestResponse(BaseModel):
    success: bool
    project_id: str
    location_id: str
    location_ids: list[str] = Field(default_factory=list)
    bucket: str
    source_prefix: str
    trj_file_count: int
    trajectory_count: int
    ingested_objects: list[str]
    skipped_file_count: int = 0
    skipped_objects: list[str] = Field(default_factory=list)
    total_detected_trj_file_count: int = 0
    run_id: str
    run_trans_id: str
    timings: dict[str, int] | None = None
    message: str


class TrjFolderCount(BaseModel):
    folder: str
    trj_file_count: int


class TrjInvalidFile(BaseModel):
    file_name: str
    object_name: str
    reason: str


class TrjDetectResponse(BaseModel):
    project_id: str
    location_id: str
    bucket: str
    source_prefix: str
    trj_file_count: int
    total_detected_trj_file_count: int
    folder_counts: list[TrjFolderCount] = Field(default_factory=list)
    invalid_trj_files: list[TrjInvalidFile] = Field(default_factory=list)
    message: str


class TrjConnectivityResponse(BaseModel):
    ok: bool
    bucket: str
    message: str


class TrjValidateJobTransRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    location_ids: list[str] = Field(default_factory=list)
    run_trans_id: str | None = None
    include_all_zones: bool = False
    include_analytics_rows: bool | None = None


class TrjAnalyticsRowsRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    location_ids: list[str] = Field(default_factory=list)
    run_trans_id: str | None = None
    include_all_zones: bool = False


class AlgReportRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    dates: list[str] = Field(..., min_length=1)
    movements: list[str] = Field(..., min_length=1, max_length=24)
    run_trans_id: str | None = None
    include_class_counts: bool = False


class AlgExportEdit(BaseModel):
    interval: str = Field(..., min_length=1, max_length=40)
    movement: str = Field(..., min_length=1, max_length=20)
    class_key: str = Field(default="", max_length=20)
    value: int = Field(..., ge=0)


class TrjExportRequest(BaseModel):
    project_id: str = ""
    location_id: str = ""
    location_ids: list[str] = Field(default_factory=list)
    run_trans_id: str | None = None
    kind: str = "volume"
    # Bikes are non-FHWA and excluded from exports by default; True folds bicycle
    # counts into Volume/Class and keeps bicycle rows in the Speed listing.
    include_bikes: bool = False
    # All Flow ATR uses the finished ALG report; modified volume keeps all raw
    # movement columns and overlays the saved ALG changes on their counts.
    source: str = ""
    edits: list[AlgExportEdit] = Field(
        default_factory=list,
        description="All Flow hand-edited ATR volume and class counts for this location",
    )


class TrjValidationIssueItem(BaseModel):
    interval: str | None = None
    file_name: str | None = None
    count: str | None = None
    expected: str | None = None
    actual: str | None = None
    detail: str | None = None
    covered_intervals: list[str] = Field(default_factory=list)


class TrjValidationFileIssues(BaseModel):
    empty_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    null_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    null_movements: list[TrjValidationIssueItem] = Field(default_factory=list)
    null_count_values: list[TrjValidationIssueItem] = Field(default_factory=list)
    unexpected_count_values: list[TrjValidationIssueItem] = Field(default_factory=list)
    invalid_type_codes: list[TrjValidationIssueItem] = Field(default_factory=list)
    missing_entry_exit: list[TrjValidationIssueItem] = Field(default_factory=list)
    row_count_mismatches: list[TrjValidationIssueItem] = Field(default_factory=list)


class TrjValidationRunIssues(BaseModel):
    missing_latest_run: list[TrjValidationIssueItem] = Field(default_factory=list)
    missing_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    db_missing_intervals: list[TrjValidationIssueItem] = Field(default_factory=list)
    files_without_capture_time: list[TrjValidationIssueItem] = Field(default_factory=list)


class TrjAnalyticsRow(BaseModel):
    interval_start: Any | None = None
    zone_index: int | None = None
    movement: str | None = None
    entry_name: str | None = None
    exit_name: str | None = None
    types: list[Any] = Field(default_factory=list)
    count_value: int = 0
    speed_value: float | None = None
    loc_index: str | None = None


class TrjAnalyticsRowsFileResult(BaseModel):
    object_name: str
    file_name: str
    trans_id: str
    rows: list[TrjAnalyticsRow] = Field(default_factory=list)


class TrjAnalyticsRowsResponse(BaseModel):
    ok: bool
    project_code: str
    location_id: str
    run_trans_id: str | None = None
    files_checked: int = 0
    analytics_mode: str = "per_file"
    results: list[TrjAnalyticsRowsFileResult] = Field(default_factory=list)
    zone_results: dict[str, list[TrjAnalyticsRowsFileResult]] = Field(default_factory=dict)


class AlgReportInterval(BaseModel):
    interval_start: Any | None = None
    movement_counts: dict[str, int] = Field(default_factory=dict)
    class_counts: dict[str, dict[str, int]] | None = None


class AlgReportResponse(BaseModel):
    ok: bool
    project_code: str
    location_id: str
    run_trans_id: str | None = None
    intervals: list[AlgReportInterval] = Field(default_factory=list)


class AlgReportSaveInterval(BaseModel):
    interval_start: datetime
    movement_counts: dict[str, int] = Field(..., min_length=1)
    original_trj_movements: dict[str, str] = Field(default_factory=dict)
    original_algorithm_counts: dict[str, int] = Field(..., min_length=1)
    manual_counts: dict[str, int | None] = Field(default_factory=dict)
    review_decision: str | None = None


class AlgClassSaveInterval(BaseModel):
    interval_start: datetime
    movement: str = Field(..., min_length=1)
    original_trj_movement: str | None = None
    original_class_counts: dict[str, int] = Field(..., min_length=1)
    manual_class_counts: dict[str, int | None] = Field(default_factory=dict)
    class_counts: dict[str, int] = Field(..., min_length=1)
    review_decision: str | None = None


class AlgReportSaveRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    run_trans_id: str = Field(..., min_length=1)
    intervals: list[AlgReportSaveInterval] = Field(..., min_length=1)
    class_intervals: list[AlgClassSaveInterval] | None = None


class AlgReportSavedRequest(BaseModel):
    project_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    run_trans_id: str | None = None


class TrjValidateJobTransFileResult(BaseModel):
    object_name: str
    file_name: str
    trans_id: str
    capture_interval: str | None = None
    row_count: int = 0
    rows: list[TrjAnalyticsRow] = Field(default_factory=list)
    ok: bool
    issues: TrjValidationFileIssues = Field(default_factory=TrjValidationFileIssues)
    issue_counts: dict[str, int] = Field(default_factory=dict)


class TrjValidateJobTransResponse(BaseModel):
    ok: bool
    project_code: str
    location_id: str
    run_trans_id: str | None = None
    run_created_at: Any | None = None
    available_runs: list[dict[str, Any]] = Field(default_factory=list)
    files_checked: int
    files_with_issues: int
    total_issues: int
    analytics_rows_included: bool = False
    run_issues: TrjValidationRunIssues = Field(default_factory=TrjValidationRunIssues)
    results: list[TrjValidateJobTransFileResult] = Field(default_factory=list)
    # When a multi-zone upload is validated, keep a location-scoped result for
    # each configured zone so the uploader can match Explorer's query scope.
    zone_validations: dict[str, Any] = Field(default_factory=dict)


def _trj_folder_counts(*, source_prefix: str, blobs: list) -> list[TrjFolderCount]:
    prefix = str(source_prefix or "").strip().replace("\\", "/").strip("/")
    selected_folder = Path(prefix).name if prefix else "selected folder"
    if prefix:
        prefix = f"{prefix}/"

    counts: dict[str, int] = {}
    for blob in blobs:
        name = str(getattr(blob, "name", "") or "")
        if prefix and not name.startswith(prefix):
            continue
        relative_name = name[len(prefix) :] if prefix else name
        parts = [part for part in relative_name.split("/") if part]
        folder = location_folder_under_prefix(parts[:-1]) or selected_folder
        counts[folder] = counts.get(folder, 0) + 1

    if not counts:
        return []

    return [
        TrjFolderCount(folder=folder, trj_file_count=counts[folder])
        for folder in sorted(counts)
    ]


def _detect_trj_child_folders(*, source_prefix: str) -> list[str]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    prefix = str(source_prefix or "").strip().replace("\\", "/").strip("/")
    if prefix:
        prefix = f"{prefix}/"

    client = get_gcs_client()
    list_kwargs = {
        "prefix": prefix,
        "delimiter": "/",
        "max_results": 2000,
    }
    try:
        try:
            iterator = client.list_blobs(bucket_name, include_trailing_delimiter=True, **list_kwargs)
        except TypeError:
            iterator = client.list_blobs(bucket_name, **list_kwargs)
        direct_objects = list(iterator)
    except NotFound:
        return []

    folders: set[str] = set()
    for child_prefix in iterator.prefixes or []:
        child = str(child_prefix)
        if not child.startswith(prefix):
            continue
        first_segment = child[len(prefix) :].strip("/").split("/")[0]
        if first_segment:
            folders.add(first_segment)

    for blob in direct_objects:
        name = str(getattr(blob, "name", "") or "")
        if not name.startswith(prefix):
            continue
        parts = [part for part in name[len(prefix) :].split("/") if part]
        if len(parts) >= 2:
            folders.add(parts[0])

    try:
        recursive_blobs = client.list_blobs(bucket_name, prefix=prefix, max_results=5000)
    except NotFound:
        recursive_blobs = []

    for blob in recursive_blobs:
        name = str(getattr(blob, "name", "") or "")
        if not name.startswith(prefix):
            continue
        parts = [part for part in name[len(prefix) :].split("/") if part]
        if len(parts) >= 2:
            folders.add(parts[0])

    return sorted(folders)


def _validate_trj_blobs_for_detection(
    blobs: list[Any],
    *,
    decode_payloads: bool = True,
) -> tuple[list[Any], list[TrjInvalidFile]]:
    valid_blobs: list[Any] = []
    invalid_files: list[TrjInvalidFile] = []

    for blob in blobs:
        object_name = str(getattr(blob, "name", "") or "")
        file_name = Path(object_name).name or object_name
        size_value = getattr(blob, "size", None)
        try:
            if size_value is not None and int(size_value or 0) == 0:
                raise ValueError("empty TRJ file")
            if decode_payloads:
                payload = load_trj_payload_from_blob(blob, object_name)
                validate_trj_payload_schema(payload)
            valid_blobs.append(blob)
        except Exception as exc:
            reason = (
                "empty TRJ file"
                if size_value is not None and int(size_value or 0) == 0
                else str(exc) or "cannot decode TRJ payload"
            )
            invalid_files.append(
                TrjInvalidFile(
                    file_name=file_name,
                    object_name=object_name,
                    reason=reason,
                )
            )

    return valid_blobs, invalid_files


def _invalid_trj_message(invalid_files: list[TrjInvalidFile]) -> str:
    count = len(invalid_files)
    return f"{count} invalid TRJ file{'s' if count != 1 else ''} found."


@router.post("/check-existing", response_model=TrjExistingCheckResponse)
@limiter.limit(_RL_TRJ_INGEST)
def check_existing_trj_endpoint(
    request: Request,
    body: TrjExistingCheckRequest,
) -> TrjExistingCheckResponse:
    """Notify Raw Upload when a selected TRJ folder/project was already ingested."""
    del request
    prefixes = list(body.source_prefixes or [])
    if body.source_prefix and body.source_prefix not in prefixes:
        prefixes.append(body.source_prefix)
    payload = check_existing_trj_uploads(
        project_id=body.project_id,
        location_id=body.location_id,
        source_prefixes=prefixes,
    )
    return TrjExistingCheckResponse(
        exists=bool(payload.get("exists")),
        matches=[TrjExistingMatch(**row) for row in (payload.get("matches") or [])],
    )


@router.post("/validate-job-trans", response_model=TrjValidateJobTransResponse)
@limiter.limit(_RL_TRJ_INGEST)
def validate_trj_job_trans_endpoint(
    request: Request,
    body: TrjValidateJobTransRequest,
) -> TrjValidateJobTransResponse:
    try:
        project_id = validate_trj_identifier(body.project_id, "Project ID")
        location_id = validate_trj_identifier(body.location_id, "Location / Custom ID")
        location_ids = [
            validate_trj_identifier(value, "Location / Custom ID")
            for value in (body.location_ids or [])
        ]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not location_ids:
        location_ids = [location_id]

    try:
        payload = validate_latest_trj_job_trans(
            project_code=project_id,
            location_id=location_id,
            location_ids=location_ids,
            run_trans_id=body.run_trans_id,
            include_all_zones=body.include_all_zones,
            include_analytics_rows=body.include_analytics_rows,
        )
    except Exception as exc:
        logger.exception("TRJ DB validation failed")
        raise HTTPException(status_code=500, detail=f"TRJ DB validation failed: {exc}") from exc

    return TrjValidateJobTransResponse(**payload)


@router.post("/analytics-rows", response_model=TrjAnalyticsRowsResponse)
@limiter.limit(_RL_TRJ_INGEST)
def fetch_trj_analytics_rows_endpoint(
    request: Request,
    body: TrjAnalyticsRowsRequest,
) -> TrjAnalyticsRowsResponse:
    try:
        project_id = validate_trj_identifier(body.project_id, "Project ID")
        location_id = validate_trj_identifier(body.location_id, "Location / Custom ID")
        location_ids = [
            validate_trj_identifier(value, "Location / Custom ID")
            for value in (body.location_ids or [])
        ]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not location_ids:
        location_ids = [location_id]

    try:
        payload = fetch_trj_analytics_rows(
            project_code=project_id,
            location_id=location_id,
            location_ids=location_ids,
            run_trans_id=body.run_trans_id,
            include_all_zones=body.include_all_zones,
        )
    except Exception as exc:
        logger.exception("TRJ analytics rows fetch failed")
        raise HTTPException(status_code=500, detail=f"TRJ analytics rows fetch failed: {exc}") from exc

    return TrjAnalyticsRowsResponse(**payload)


@router.post("/alg-report", response_model=AlgReportResponse)
@limiter.limit(_RL_TRJ_INGEST)
def fetch_alg_report_endpoint(
    request: Request,
    body: AlgReportRequest,
) -> AlgReportResponse:
    try:
        project_id = validate_trj_identifier(body.project_id, "Project ID")
        location_id = validate_trj_identifier(body.location_id, "Location / Custom ID")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        dates = sorted({date.fromisoformat(value).isoformat() for value in body.dates})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid ALG report date: {exc}") from exc
    movements = list(dict.fromkeys(value.strip().upper() for value in body.movements if value.strip()))
    if not movements:
        raise HTTPException(status_code=400, detail="At least one ALG report movement is required.")

    try:
        payload = fetch_alg_report_intervals(
            project_code=project_id,
            location_id=location_id,
            dates=dates,
            movements=movements,
            run_trans_id=body.run_trans_id,
            include_class_counts=body.include_class_counts,
        )
    except Exception as exc:
        logger.exception("ALG report data fetch failed")
        raise HTTPException(status_code=500, detail=f"ALG report data fetch failed: {exc}") from exc

    return AlgReportResponse(**payload)


@router.post("/alg-report/save")
@limiter.limit(_RL_TRJ_INGEST)
def save_alg_report_endpoint(
    request: Request,
    body: AlgReportSaveRequest,
) -> dict[str, Any]:
    try:
        project_id = validate_trj_identifier(body.project_id, "Project ID")
        location_id = validate_trj_identifier(body.location_id, "Location / Custom ID")
        run_trans_id = validate_trj_identifier(body.run_trans_id, "TRJ run transaction ID")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        return save_alg_report_intervals(
            project_code=project_id,
            location_id=location_id,
            run_trans_id=run_trans_id,
            intervals=[item.model_dump() for item in body.intervals],
            created_by=resolve_request_created_by(request),
            class_intervals=(
                None
                if body.class_intervals is None
                else [item.model_dump() for item in body.class_intervals]
            ),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("ALG report save failed")
        raise HTTPException(status_code=500, detail=f"ALG report save failed: {exc}") from exc


@router.post("/alg-report/saved")
@limiter.limit(_RL_TRJ_INGEST)
def fetch_saved_alg_report_endpoint(
    request: Request,
    body: AlgReportSavedRequest,
) -> dict[str, Any]:
    try:
        project_id = validate_trj_identifier(body.project_id, "Project ID")
        location_id = validate_trj_identifier(body.location_id, "Location / Custom ID")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        return fetch_saved_alg_report_intervals(
            project_code=project_id,
            location_id=location_id,
            run_trans_id=body.run_trans_id,
        )
    except Exception as exc:
        logger.exception("Saved ALG report fetch failed")
        raise HTTPException(status_code=500, detail=f"Saved ALG report fetch failed: {exc}") from exc


@router.get("/connectivity", response_model=TrjConnectivityResponse)
def check_trj_connectivity() -> TrjConnectivityResponse:
    bucket_name = settings.gcs_bucket_name
    try:
        client = get_gcs_client()
        try:
            iterator = client.list_blobs(bucket_name, max_results=1, timeout=2)
        except TypeError:
            iterator = client.list_blobs(bucket_name, max_results=1)
        next(iter(iterator), None)
    except Exception as exc:
        # The client's connectivity probe only needs to know the backend is
        # reachable (i.e. the user's connection is back). Storage being down is a
        # separate condition reported in the body with a 200 — returning 503 here
        # would keep Retry disabled even when the user's internet is fine.
        return TrjConnectivityResponse(
            ok=False,
            bucket=bucket_name,
            message=f"TRJ storage is not reachable: {exc}",
        )
    return TrjConnectivityResponse(ok=True, bucket=bucket_name, message="TRJ storage is reachable.")


_EXPORT_BUILDERS = {
    "volume": build_trj_volume_report,
    "class": build_trj_class_report,
    "speed": build_trj_speed_report,
}
_ALG_EXPORT_BUILDERS = {
    "volume": build_alg_volume_report,
    "class": build_alg_class_report,
}


def _alg_export_edits(edits: list[AlgExportEdit] | None) -> list[dict[str, Any]]:
    return [
        {
            "interval": item.interval,
            "movement": item.movement,
            "class_key": item.class_key,
            "value": item.value,
        }
        for item in edits or []
    ]


_MODIFIED_EXPORT_BUILDERS = {
    "volume": build_trj_modified_volume_report,
}


@router.post("/export")
@limiter.limit(_RL_TRJ_INGEST)
def export_trj_endpoint(request: Request, body: TrjExportRequest) -> Response:
    """Stream an ALG-style report of the latest TRJ ingest run (kind: volume | class | speed)."""
    kind = str(body.kind or "volume").strip().lower()
    source = str(body.source or "").strip().lower()
    builders = (
        _ALG_EXPORT_BUILDERS
        if source in {"alg_report", "alg"}
        else _MODIFIED_EXPORT_BUILDERS
        if source == "modified"
        else _EXPORT_BUILDERS
    )
    builder = builders.get(kind)
    if builder is None:
        raise HTTPException(status_code=400, detail=f"Export kind '{kind}' is not supported yet.")

    try:
        project_id = validate_optional_trj_identifier(body.project_id, "Project ID")
        location_id = validate_optional_trj_identifier(body.location_id, "Location / Custom ID")
        location_ids = list(dict.fromkeys(
            validate_optional_trj_identifier(value, "Location / Custom ID")
            for value in body.location_ids
            if str(value or "").strip()
        ))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        export_kwargs = {
            "project_code": project_id,
            "location_id": location_id,
            "run_trans_id": body.run_trans_id,
            "include_bikes": bool(body.include_bikes),
        }
        if source == "modified":
            export_kwargs["location_ids"] = location_ids or ([location_id] if location_id else [])
        if source in {"alg_report", "alg"} and body.edits:
            export_kwargs["edits"] = _alg_export_edits(body.edits)
        filename, content, media_type = builder(
            **export_kwargs,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("TRJ %s export failed", kind)
        raise HTTPException(status_code=500, detail=f"TRJ {kind} export failed: {exc}") from exc

    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(len(content)),
            "Access-Control-Expose-Headers": "Content-Disposition, Content-Length",
        },
    )

"""
Description: API endpoint used to ingest TRJ files into the database.
    This endpoint:
    1. Receives the project ID and location/custom ID from the frontend.
    2. Optionally receives a custom GCS source prefix.
    3. Calls ingest_trj_files_to_database() to process the TRJ files.
    4. Commits the database transaction if successful.
    5. Rolls back the database transaction if an error occurs.
    6. Returns a structured response to the frontend.

Input:
    request: FastAPI request object required by the rate limiter.
    body: Validated request body containing project_id, location_id, and optional source_prefix.
    db: Active database session injected by FastAPI.

Output:
    TrjIngestResponse containing the ingestion result, counts, skipped files, run IDs, and message.
    Raises:
        HTTPException 404:
            When no TRJ files are found under the source prefix.

        HTTPException 400:
            When required values like project_id or location_id are invalid.

        HTTPException 500:
            When an unexpected error happens during TRJ ingestion.
"""
@router.post("", response_model=TrjIngestResponse)
@limiter.limit(_RL_TRJ_INGEST)
async def ingest_trj_endpoint(
    request: Request,
    body: TrjIngestRequest,
    db: Session = Depends(get_db),
) -> TrjIngestResponse:
    del db
    logger.info(
        "TRJ ingest requested: project_id=%s location_id=%s source_prefix=%s",
        body.project_id,
        body.location_id,
        body.source_prefix,
    )

    try:
        startup_error = getattr(request.app.state, "ingestify_startup_error", None)
        if startup_error:
            raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")
        runtime = getattr(request.app.state, "ingestify_runtime", None)
        result = await ingest_trj_files_async(
            project_id=body.project_id,
            location_id=body.location_id,
            location_ids=body.location_ids,
            source_prefix=body.source_prefix,
            source_prefixes=body.source_prefixes,
            created_by=resolve_request_created_by(request),
            runtime=runtime,
            engine=body.engine,
            skip_object_names=body.skip_object_names,
        )

        logger.info(
            "TRJ ingest completed: files=%s rows=%s source_prefix=%s",
            result.get("trj_file_count"),
            result.get("trajectory_count"),
            result.get("source_prefix"),
        )

        return TrjIngestResponse(**result)

    except FileNotFoundError as exc:
        logger.warning("TRJ ingest failed, no files found: %s", exc)
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    except ValueError as exc:
        logger.warning("TRJ ingest validation failed: %s", exc)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    except Exception as exc:
        logger.exception("TRJ ingest failed")
        raise HTTPException(
            status_code=500,
            detail=f"TRJ ingest failed: {exc}",
        ) from exc


@router.post("/stream")
@limiter.limit(_RL_TRJ_INGEST)
async def ingest_trj_stream_endpoint(
    request: Request,
    body: TrjIngestRequest,
) -> StreamingResponse:
    """Stream TRJ ingest progress as NDJSON, then the final result."""
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")
    runtime = getattr(request.app.state, "ingestify_runtime", None)

    queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()
    disconnected = {"flag": False}

    def progress_callback(progress: dict[str, Any]) -> None:
        queue.put_nowait(("progress", progress))

    async def run_ingest() -> None:
        try:
            result = await ingest_trj_files_async(
                project_id=body.project_id,
                location_id=body.location_id,
                location_ids=body.location_ids,
                source_prefix=body.source_prefix,
                source_prefixes=body.source_prefixes,
                created_by=resolve_request_created_by(request),
                runtime=runtime,
                progress_callback=progress_callback,
                cancel_check=lambda: disconnected["flag"],
                engine=body.engine,
                skip_object_names=body.skip_object_names,
            )
            await queue.put(("result", result))
        except BaseException as exc:
            if isinstance(exc, (SystemExit, KeyboardInterrupt)):
                raise
            await put_ingest_failure(queue, exc)

    return StreamingResponse(
        iter_trj_ingest_ndjson(
            request=request,
            disconnected=disconnected,
            queue=queue,
            run_ingest=run_ingest,
        ),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _parse_trj_location_ids_form(location_ids_raw: str, location_id: str) -> list[str]:
    raw = (location_ids_raw or "").strip()
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                values = [str(value).strip() for value in parsed if str(value).strip()]
                if values:
                    return values
        except json.JSONDecodeError:
            values = [part.strip() for part in raw.split(",") if part.strip()]
            if values:
                return values
    location_id = str(location_id or "").strip()
    return [location_id] if location_id else []


@router.post("/stream-local")
@limiter.limit(_RL_TRJ_INGEST)
async def ingest_trj_local_stream_endpoint(
    request: Request,
    files: list[UploadFile] = File(...),
    project_id: str = Form(...),
    location_id: str = Form(...),
    location_ids: str = Form(default=""),
    source_label: str = Form(default="local"),
    engine: str | None = Form(default=None),
) -> StreamingResponse:
    """Stream local TRJ ingest progress as NDJSON using the same concurrent pipeline as GCS."""
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")
    runtime = getattr(request.app.state, "ingestify_runtime", None)

    try:
        project_id = validate_trj_identifier(project_id, "Project ID")
        location_id = validate_trj_identifier(location_id, "Location / Custom ID")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    resolved_location_ids = _parse_trj_location_ids_form(location_ids, location_id)
    try:
        resolved_location_ids = [
            validate_trj_identifier(value, f"Location / Custom ID for Zone {index}")
            for index, value in enumerate(resolved_location_ids)
        ]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    location_id = resolved_location_ids[0]

    local_files: list[tuple[str, bytes]] = []
    for upload in files:
        filename = (upload.filename or "").strip()
        if not filename.lower().endswith(".trj"):
            raise HTTPException(status_code=400, detail=f"Only .trj files are supported ({filename or 'unnamed'})")
        file_bytes = await upload.read()
        if not file_bytes:
            continue
        local_files.append((filename, file_bytes))
    if not local_files:
        raise HTTPException(status_code=400, detail="No TRJ files were provided.")

    queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()
    disconnected = {"flag": False}
    label = str(source_label or "").strip() or "local"

    def progress_callback(progress: dict[str, Any]) -> None:
        queue.put_nowait(("progress", progress))

    async def run_ingest() -> None:
        try:
            result = await ingest_trj_files_async(
                project_id=project_id,
                location_id=location_id,
                location_ids=resolved_location_ids,
                source_prefix=label,
                local_files=local_files,
                created_by=resolve_request_created_by(request) or "trj_local_api",
                runtime=runtime,
                progress_callback=progress_callback,
                cancel_check=lambda: disconnected["flag"],
                engine=engine,
            )
            await queue.put(("result", result))
        except BaseException as exc:
            if isinstance(exc, (SystemExit, KeyboardInterrupt)):
                raise
            await put_ingest_failure(queue, exc)

    return StreamingResponse(
        iter_trj_ingest_ndjson(
            request=request,
            disconnected=disconnected,
            queue=queue,
            run_ingest=run_ingest,
        ),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/detect", response_model=TrjDetectResponse)
@limiter.limit(_RL_TRJ_INGEST)
def detect_trj_files_endpoint(
    request: Request,
    project_id: str = Query(""),
    location_id: str = Query(""),
    source_prefix: str | None = None,
    source_prefixes: list[str] = Query(default_factory=list),
) -> TrjDetectResponse:
    settings = get_settings()
    try:
        project_id = validate_optional_trj_identifier(project_id, "Project ID")
        location_id = validate_optional_trj_identifier(location_id, "Location / Custom ID")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    source_prefix_values = [str(p or "").strip() for p in source_prefixes if str(p or "").strip()]
    source_prefix = str(source_prefix or "").strip() or None
    if source_prefix and not source_prefix_values:
        source_prefix_values = [source_prefix]
    if not source_prefix_values and (not project_id or not location_id):
        raise HTTPException(status_code=400, detail="Select a TRJ folder or enter Project ID and Location / Custom ID.")
    if not source_prefix_values:
        source_prefix_values = [
            build_trj_source_prefix(
                project_id=project_id,
                location_id=location_id,
            )
        ]
    final_source_prefix = source_prefix_values[0] if len(source_prefix_values) == 1 else ";".join(source_prefix_values)
    blobs_by_name: dict[str, Any] = {}
    for prefix in source_prefix_values:
        for blob in find_trj_blobs(source_prefix=prefix):
            blobs_by_name[str(blob.name)] = blob
    blobs = sorted(blobs_by_name.values(), key=lambda blob: str(blob.name))
    valid_blobs, invalid_files = _validate_trj_blobs_for_detection(blobs, decode_payloads=False)
    valid_count = len(valid_blobs)
    total_count = len(blobs)
    folder_counts = _trj_folder_counts(source_prefix=final_source_prefix, blobs=valid_blobs) if valid_count else []
    if total_count == 0:
        message = (
            no_trj_files_message(
                project_id=project_id,
                location_id=location_id,
                source_prefix=final_source_prefix,
            )
            if project_id and location_id
            else f"No existing TRJ files found in GCS under {final_source_prefix}."
        )
    elif invalid_files:
        message = (
            f"{valid_count} valid TRJ file{'s' if valid_count != 1 else ''} detected. "
            f"{_invalid_trj_message(invalid_files)}"
        )
    else:
        message = f"{valid_count} TRJ file{'s' if valid_count != 1 else ''} detected."

    return TrjDetectResponse(
        project_id=project_id,
        location_id=location_id,
        bucket=settings.gcs_bucket_name,
        source_prefix=final_source_prefix,
        trj_file_count=valid_count,
        total_detected_trj_file_count=total_count,
        folder_counts=folder_counts,
        invalid_trj_files=invalid_files,
        message=message,
    )


class TrjFileUploadResponse(BaseModel):
    accepted: int
    trans_id: str
    file_type: str = "trj"
    source_file: str
    written_job_rows: int
    message: str


@router.post("/upload/trj", response_model=TrjFileUploadResponse)
@limiter.limit(_RL_TRJ_INGEST)
async def upload_trj_file_endpoint(
    request: Request,
    file: UploadFile = File(...),
    created_by: str | None = Form(default=None),
    trans_id: str | None = Form(default=None),
    include_raw_segment_b64: bool = Form(default=False),
    project_id: str = Form(default=""),
    location_id: str = Form(default=""),
) -> TrjFileUploadResponse:
    """Single-file TRJ upload."""
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise HTTPException(status_code=503, detail=f"TRJ ingest unavailable: {startup_error}")

    filename = (file.filename or "").strip()
    if not filename.lower().endswith(".trj"):
        raise HTTPException(status_code=400, detail="Only .trj files are supported")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file")

    try:
        project_id = validate_optional_trj_identifier(project_id, "Project ID")
        location_id = validate_optional_trj_identifier(location_id, "Location / Custom ID")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    actor = resolve_request_created_by(request) or normalize_created_by(created_by) or "trj_api"

    from app.trj.ingestify.runtime import build_trj_form_from_bytes_worker, get_ingestify_runtime
    from app.trj.ingestify.dimension_context import prepare_trj_dimension_context
    from app.trj.ingestify.trj_publish import publish_trj_upload_form
    from app.trj.ingestify.jobs import _create_trj_ingest_run, _finalize_trj_ingest_run

    runtime = getattr(request.app.state, "ingestify_runtime", None) or get_ingestify_runtime()
    loop = asyncio.get_running_loop()
    upload_form = await loop.run_in_executor(
        runtime.parse_pool,
        build_trj_form_from_bytes_worker,
        filename,
        file_bytes,
        actor,
        include_raw_segment_b64,
    )
    if not upload_form.validation_status:
        raise HTTPException(status_code=400, detail="; ".join(upload_form.validation_errors))

    session = get_session_factory()()
    try:
        dim_context = prepare_trj_dimension_context(
            session,
            form=upload_form,
            created_by=actor,
            project_id=project_id,
            location_id=location_id,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()

    resolved_trans_id = uuid.UUID(trans_id) if trans_id else uuid.uuid4()

    # Parent the file to a trj_ingest_run row so DB validation / export / analytics
    # (all keyed on parent_trans_id / trans_type='trj_ingest_run') can find it.
    # Only meaningful when a project + location were provided to resolve a run.
    parent_run_id = None
    if project_id and location_id:
        parent_run_id = _create_trj_ingest_run(
            get_session_factory(),
            project_id=project_id,
            location_id=location_id,
            source_prefix=filename,
            total_files=1,
            created_by=actor,
        )

    write_result = publish_trj_upload_form(
        form=upload_form,
        pubsub=runtime.pubsub,
        trans_id=resolved_trans_id,
        parent_trans_id=parent_run_id,
        created_by=actor,
        wait_for_ack=True,
        loc_id=dim_context["loc_id"],
        proj_id=dim_context["proj_id"],
        project_code=dim_context["project_code"],
        vehicle_type_ids=dim_context["vehicle_type_ids"],
    )

    if parent_run_id is not None:
        _finalize_trj_ingest_run(
            get_session_factory(),
            run_id=parent_run_id,
            status="completed",
            trj_file_count=1,
            trajectory_count=int(write_result.get("job_rows") or 0),
            skipped_file_count=0,
        )

    return TrjFileUploadResponse(
        accepted=1,
        trans_id=str(resolved_trans_id),
        source_file=filename,
        written_job_rows=int(write_result.get("job_rows") or 0),
        message=f"Queued {write_result.get('job_rows', 0)} trajectory rows.",
    )
