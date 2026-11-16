from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import time
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.rate_limit import limiter
from app.services.gcs_client import (
    create_resumable_upload_session_url,
    ensure_bucket_exists,
    upload_blob,
)
from app.bt.bt_paths import (
    is_valid_bt_csv_validation_path,
    is_plottable_csv_object_path,
    normalize_plottable_object_path,
)
from app.bt.bt_upload_validate import (
    decode_validation_b64,
    upload_content_warnings,
    validate_manual_count_csv_bytes,
    validate_plottable_csv_path_name,
)
from app.bt.bt_validate import (
    bt_db_check_issue_counts,
    source_file_issues_from_bytes,
    validate_job_trans_batch,
)
from app.bt.bt_data_visual import get_data_visual_series
from app.bt.bt_export import (
    EXPORT_ALL_TYPE_CODE,
    build_csv_export_zip,
    build_export_download_filename,
    group_object_names_by_vehicle_type,
)
from app.bt.ingestify.plot_jobs import execute_bt_plot_bulk_async
from app.services.upload_paths import blob_name_for_upload, unsafe_relative_path
from app.services.upload_sync import compute_upload_diff, remove_orphan_objects
from app.services.ad_identity import resolve_request_created_by
from app.ingest.upload_safety import (
    is_infrastructure_error,
    is_infrastructure_error_message,
    safe_upload_error,
)

router = APIRouter(prefix="/api/upload", tags=["upload"])
settings = get_settings()
logger = logging.getLogger(__name__)

# Same ceiling as analytics explorer / All Flow file lists. A parent project
# folder with many loc / type / day CSVs routinely exceeds a few hundred files.
_CSV_EXPORT_MAX_ITEMS = 5000

# Rate limits (SlowAPI) — disabled when settings.rate_limit_disabled=True
_RL_LIMITS = f"{settings.rate_limit_limits_per_min}/minute"
_RL_RESUMABLE_INIT = f"{settings.rate_limit_resumable_init_per_min}/minute"
_RL_MULTIPART = f"{settings.rate_limit_multipart_per_min}/minute"
_RL_PLOT = f"{settings.rate_limit_plot_per_min}/minute"
_RL_DIFF = f"{settings.rate_limit_gcs_browse_per_min}/minute"


def _max_file_bytes() -> int:
    return int(settings.upload_max_file_mb) * 1024 * 1024


def _max_total_bytes() -> int:
    return int(settings.upload_max_total_mb) * 1024 * 1024


def plot_bulk_too_large_message(item_count: int, max_items: int | None = None) -> str | None:
    """Return an error message when a plot/bulk payload exceeds the batch cap, else None."""
    limit = max(1, int(max_items if max_items is not None else settings.plot_bulk_max_items))
    if item_count > limit:
        return f"At most {limit} files per plot batch (received {item_count})."
    return None


def _cid(request: Request) -> str:
    return getattr(request.state, "correlation_id", "unknown")


def _err(status: int, code: str, message: str, request: Request) -> HTTPException:
    return HTTPException(
        status_code=status,
        detail={"error": code, "message": message, "request_id": _cid(request)},
    )


def _log_event(request: Request, event: str, **fields: Any) -> None:
    payload = {"event": event, "request_id": _cid(request), **fields}
    logger.info("%s", json.dumps(payload, default=str))


class UploadResult(BaseModel):
    filename: str
    gcs_path: str
    size_bytes: int


class UploadResponse(BaseModel):
    uploaded: list[UploadResult]
    skipped: list[str]
    errors: list[str]
    total_files: int
    bucket: str


class UploadLimitsResponse(BaseModel):
    max_file_mb: int
    max_total_mb: int
    max_concurrent_resumable: int
    plot_bulk_max_items: int
    bucket: str


class ResumableInitBody(BaseModel):
    destination_prefix: str = Field("", description="GCS prefix without leading/trailing slashes")
    object_name: str = Field(..., description="Path relative to prefix (same as multipart filename)")
    content_type: str = "application/octet-stream"
    size_bytes: int = Field(..., ge=0)
    upload_origin: str | None = Field(None, description="Browser origin for GCS CORS, e.g. https://app.example.com")


class ResumableInitResponse(BaseModel):
    upload_url: str
    bucket: str
    object_name: str
    gcs_uri: str
    max_file_bytes: int
    request_id: str


class ResumableInitBulkItem(BaseModel):
    object_name: str = Field(..., description="Path relative to prefix (same as multipart filename)")
    content_type: str = "application/octet-stream"
    size_bytes: int = Field(..., ge=0)


class ResumableInitBulkBody(BaseModel):
    destination_prefix: str = Field("", description="GCS prefix without leading/trailing slashes")
    upload_origin: str | None = Field(None, description="Browser origin for GCS CORS")
    items: list[ResumableInitBulkItem] = Field(..., min_length=1, max_length=64)


class ResumableInitBulkResponse(BaseModel):
    sessions: list[ResumableInitResponse]
    request_id: str


class PlotBulkItem(BaseModel):
    gcs_uri: str = Field("", description="Full gs:// URI. Optional when content_b64 is set.")
    object_name: str = Field(..., description="Relative upload path")
    content_b64: str | None = Field(
        None,
        description="Optional file bytes (base64). When set, plot uses these bytes instead of GCS download.",
    )
    plot_project_code: str | None = Field(
        None,
        description="Optional project for Locations List dim_loc",
    )
    kmz_study: str | None = Field(
        None,
        description="When plotting a KMZ, ATR saves midblock pins as a001 without touching TMC 001.",
    )


class PlotBulkRequest(BaseModel):
    destination_prefix: str = Field("", description="GCS prefix without leading/trailing slashes")
    plot_project_code: str | None = Field(
        None,
        description="Default project for Locations List rows in this batch",
    )
    items: list[PlotBulkItem] = Field(..., min_length=1, max_length=100)
    run_loc_backfill: bool = Field(
        True,
        description="When false, skip project loc_id backfill (client runs once after final chunk).",
    )


class PlotBulkFileResult(BaseModel):
    object_name: str
    plotted: bool
    table: str | None = None
    rows_inserted: int = 0
    skipped_reason: str | None = None
    plot_type: str | None = None
    trans_id: str | None = None


class PlotBulkResponse(BaseModel):
    total_files: int
    plotted: int
    failed: int
    total_inserted: int
    files: list[PlotBulkFileResult]
    duration_ms: int = 0
    request_id: str


class UploadDiffEntry(BaseModel):
    object_name: str
    blob_name: str
    size_bytes: int = 0


class UploadDiffRequest(BaseModel):
    destination_prefix: str = Field(..., description="GCS prefix, e.g. moved-from-storage/26-430064/001")
    planned_paths: list[str] = Field(..., description="Relative paths from upload plan (Manual-counts/...)")


class AppendRenameEntry(BaseModel):
    planned_path: str
    upload_path: str
    blob_name: str


class UploadDiffResponse(BaseModel):
    bucket: str
    prefix: str
    new_files: list[str]
    overwrites: list[UploadDiffEntry]
    removed: list[UploadDiffEntry]
    existing_paths: list[str] = Field(default_factory=list)
    upload_path_map: dict[str, str] = Field(default_factory=dict)
    append_renames: list[AppendRenameEntry] = Field(default_factory=list)


class RemoveOrphansRequest(BaseModel):
    destination_prefix: str
    object_names: list[str] = Field(..., description="Relative paths to delete from GCS (and CSV plots from DB)")
    project_code: str | None = Field(None, description="dim_proj.project_code for CSV DB cleanup")


class JobTransIssueItem(BaseModel):
    interval: str | None = None
    time: str | None = None
    column: str | None = None
    value: str | None = None
    detail: str | None = None
    line: int | None = Field(None, description="1-based CSV/Excel row for the TIME data line")


class JobTransFileIssues(BaseModel):
    missing_intervals: list[JobTransIssueItem] = Field(default_factory=list)
    empty_cells: list[JobTransIssueItem] = Field(default_factory=list)
    decimal_count_cells: list[JobTransIssueItem] = Field(default_factory=list)
    negative_count_cells: list[JobTransIssueItem] = Field(default_factory=list)
    invalid_numeric_cells: list[JobTransIssueItem] = Field(default_factory=list)
    invalid_time_rows: list[JobTransIssueItem] = Field(default_factory=list)
    unknown_columns: list[JobTransIssueItem] = Field(default_factory=list)
    duplicate_time_rows: list[JobTransIssueItem] = Field(default_factory=list)
    out_of_order_time_rows: list[JobTransIssueItem] = Field(default_factory=list)
    nonstandard_time_format: list[JobTransIssueItem] = Field(default_factory=list)
    duplicate_column_headers: list[JobTransIssueItem] = Field(default_factory=list)
    blank_column_headers: list[JobTransIssueItem] = Field(default_factory=list)
    null_count_values: list[JobTransIssueItem] = Field(default_factory=list)
    db_missing_intervals: list[JobTransIssueItem] = Field(default_factory=list)
    validation_incomplete: list[JobTransIssueItem] = Field(default_factory=list)
    not_plotted_to_db: list[JobTransIssueItem] = Field(default_factory=list)


class ValidateCsvItem(BaseModel):
    object_name: str = Field(..., description="Planned path, e.g. Manual-counts/Cars/file.csv")
    content_b64: str | None = Field(
        None,
        description="Base64 file bytes (may be truncated for large files). Required for content checks.",
    )
    truncated: bool = False


class ValidateCsvResult(BaseModel):
    object_name: str
    ok: bool
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(
        default_factory=list,
        description=(
            "Legacy string warnings (mirrors issues). Prefer structured issues for "
            "Data Quality parity with post-upload validation."
        ),
    )
    issues: JobTransFileIssues = Field(
        default_factory=JobTransFileIssues,
        description="Structured data quality findings (same categories as validate-job-trans).",
    )
    issue_counts: dict[str, int] = Field(default_factory=dict)
    row_count: int = 0
    truncated: bool = False


class ValidateCsvsRequest(BaseModel):
    project_code: str | None = Field(
        None,
        description="Typed or selected project code; paths must resolve to this YY-NNNNNN base.",
    )
    items: list[ValidateCsvItem] = Field(..., min_length=1, max_length=30)


class ValidateCsvsResponse(BaseModel):
    results: list[ValidateCsvResult]
    request_id: str


class ValidateJobTransRequest(BaseModel):
    project_code: str = Field(..., description="dim_proj.project_code, e.g. 26-430064")
    destination_prefix: str = Field(..., description="GCS prefix used for upload")
    object_names: list[str] = Field(..., min_length=1, max_length=60, description="Uploaded CSV paths")


class ValidateJobTransFileResult(BaseModel):
    object_name: str
    file_name: str
    ok: bool
    skipped: bool = False
    skip_reason: str | None = None
    trans_id: str | None = None
    issues: JobTransFileIssues = Field(default_factory=JobTransFileIssues)
    issue_counts: dict[str, int] = Field(default_factory=dict)


class ValidateJobTransResponse(BaseModel):
    ok: bool
    project_code: str
    files_checked: int
    files_with_issues: int
    total_issues: int
    results: list[ValidateJobTransFileResult]
    request_id: str


class DataVisualRequest(BaseModel):
    project_code: str = Field(..., description="dim_proj.project_code, e.g. 26-430064")
    destination_prefix: str = Field(..., description="GCS prefix used for upload")
    object_names: list[str] = Field(..., min_length=1, max_length=60, description="Uploaded CSV paths")
    trans_ids_by_object_name: dict[str, str] | None = Field(
        None,
        description="Optional object_name → trans_id map to skip lookup after plot",
    )


class DataVisualMovementSeries(BaseModel):
    values: list[int | None]
    sudden_drops: list[bool]


class DataVisualFile(BaseModel):
    object_name: str
    file_name: str
    trans_id: str
    intervals: list[str]
    nonstandard_time: list[bool] = Field(default_factory=list)
    movements: list[str]
    series: dict[str, DataVisualMovementSeries]


class DataVisualResponse(BaseModel):
    ok: bool
    project_code: str
    files: list[DataVisualFile]
    request_id: str


class RemoveOrphansResponse(BaseModel):
    deleted_gcs: list[str]
    deleted_db: list[str]
    skipped_db: list[str]
    errors: list[str]
    request_id: str


class CsvExportGroupsRequest(BaseModel):
    object_names: list[str] = Field(
        ...,
        min_length=1,
        max_length=_CSV_EXPORT_MAX_ITEMS,
        description="Uploaded CSV paths to group by vehicle type",
    )


class CsvExportGroup(BaseModel):
    type_code: str
    label: str
    file_count: int
    object_names: list[str]


class CsvExportGroupsResponse(BaseModel):
    groups: list[CsvExportGroup]
    request_id: str


class CsvExportEdit(BaseModel):
    interval: str = Field(..., min_length=1, max_length=40)
    movement: str = Field(..., min_length=1, max_length=20)
    value: int = Field(..., ge=0)


class CsvExportRequest(BaseModel):
    destination_prefix: str = Field(..., description="GCS prefix used for upload")
    object_names: list[str] = Field(
        ...,
        min_length=1,
        max_length=_CSV_EXPORT_MAX_ITEMS,
        description="Uploaded CSV paths eligible for export",
    )
    type_codes: list[str] = Field(
        ..., min_length=1, description="Vehicle type codes to include, e.g. BT-BIKES"
    )
    project_code: str = ""
    edits_by_object: dict[str, list[CsvExportEdit]] = Field(
        default_factory=dict,
        description="All Flow hand-edited counts per uploaded CSV path",
    )


@router.post("/diff", response_model=UploadDiffResponse)
@limiter.limit(_RL_DIFF)
async def upload_diff(request: Request, body: UploadDiffRequest) -> UploadDiffResponse:
    """Compare a planned BT upload batch against objects already stored under destination_prefix."""
    prefix = body.destination_prefix.strip().strip("/")
    if unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    for path in body.planned_paths:
        if unsafe_relative_path(path):
            raise _err(400, "INVALID_PATH", f"Invalid planned path: {path}", request)

    try:
        result = compute_upload_diff(
            destination_prefix=prefix,
            planned_paths=body.planned_paths,
        )
    except Exception as exc:
        logger.exception("upload_diff failed")
        raise _err(502, "DIFF_FAILED", f"Could not compare upload plan with GCS: {exc}", request) from exc

    _log_event(
        request,
        "upload_diff_ok",
        prefix=prefix,
        new=len(result["new_files"]),
        overwrites=len(result["overwrites"]),
        removed=len(result["removed"]),
    )
    return UploadDiffResponse(**result)


@router.post("/remove-orphans", response_model=RemoveOrphansResponse)
@limiter.limit(_RL_DIFF)
async def upload_remove_orphans(request: Request, body: RemoveOrphansRequest) -> RemoveOrphansResponse:
    """Delete GCS objects (and plotted CSV rows) the user excluded from the new upload batch."""
    prefix = body.destination_prefix.strip().strip("/")
    if unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    for path in body.object_names:
        if unsafe_relative_path(path):
            raise _err(400, "INVALID_PATH", f"Invalid object path: {path}", request)

    try:
        result = remove_orphan_objects(
            destination_prefix=prefix,
            object_names=body.object_names,
            project_code=body.project_code,
        )
    except Exception as exc:
        logger.exception("upload_remove_orphans failed")
        raise _err(502, "REMOVE_FAILED", f"Could not remove orphan objects: {exc}", request) from exc

    _log_event(
        request,
        "upload_remove_orphans_ok",
        prefix=prefix,
        deleted_gcs=len(result["deleted_gcs"]),
        deleted_db=len(result["deleted_db"]),
        errors=len(result["errors"]),
    )
    return RemoveOrphansResponse(**result, request_id=_cid(request))


@router.get("/limits", response_model=UploadLimitsResponse)
@limiter.limit(_RL_LIMITS)
async def upload_limits(request: Request) -> UploadLimitsResponse:
    return UploadLimitsResponse(
        max_file_mb=int(settings.upload_max_file_mb),
        max_total_mb=int(settings.upload_max_total_mb),
        max_concurrent_resumable=int(settings.upload_max_concurrent_resumable),
        plot_bulk_max_items=max(1, int(settings.plot_bulk_max_items)),
        bucket=settings.gcs_bucket_name,
    )


@router.post("/validate-csvs", response_model=ValidateCsvsResponse)
@limiter.limit(_RL_LIMITS)
async def validate_manual_count_csvs(request: Request, body: ValidateCsvsRequest) -> ValidateCsvsResponse:
    """Parse manual-count CSVs with the same logic as DB plot (pre-upload check)."""
    selection_names = [
        (item.object_name or "").replace("\\", "/").strip() for item in body.items
    ]
    expected_project = (body.project_code or "").strip() or None
    results: list[ValidateCsvResult] = []
    for item in body.items:
        name = (item.object_name or "").replace("\\", "/").strip()
        if not is_valid_bt_csv_validation_path(
            name, selection_object_names=selection_names
        ):
            results.append(
                ValidateCsvResult(
                    object_name=name or item.object_name,
                    ok=False,
                    errors=[
                        "Not in scope for validation "
                        "(check Flowed/CSV files, or a CSV placed directly in the uploaded folder)."
                    ],
                )
            )
            continue
        ok_path, path_errors = validate_plottable_csv_path_name(
            name,
            expected_project_code=expected_project,
        )
        if not ok_path:
            results.append(
                ValidateCsvResult(object_name=name, ok=False, errors=path_errors)
            )
            continue
        if not item.content_b64:
            results.append(
                ValidateCsvResult(object_name=name, ok=True, errors=[])
            )
            continue
        try:
            raw = decode_validation_b64(item.content_b64)
        except ValueError as exc:
            results.append(
                ValidateCsvResult(object_name=name, ok=False, errors=[str(exc)], truncated=item.truncated)
            )
            continue
        ok, errors, row_count = validate_manual_count_csv_bytes(raw, object_name=name)
        issues_raw: dict[str, list] = {}
        if ok:
            issues_raw = source_file_issues_from_bytes(raw, object_name=name)
            if item.truncated:
                issues_raw = {
                    **issues_raw,
                    "validation_incomplete": [
                        *(issues_raw.get("validation_incomplete") or []),
                        {
                            "detail": (
                                "Only the first 5 MB was pre-checked; run Data Quality "
                                "again after upload to validate the full file."
                            )
                        },
                    ],
                }
        issues = JobTransFileIssues(**{
            key: issues_raw.get(key, [])
            for key in JobTransFileIssues.model_fields.keys()
        })
        issue_counts = bt_db_check_issue_counts(issues_raw) if ok else {}
        results.append(
            ValidateCsvResult(
                object_name=name,
                ok=ok,
                errors=errors,
                warnings=upload_content_warnings(raw) if ok else [],
                issues=issues,
                issue_counts=issue_counts,
                row_count=row_count,
                truncated=item.truncated,
            )
        )
    return ValidateCsvsResponse(results=results, request_id=_cid(request))


@router.post("/validate-job-trans", response_model=ValidateJobTransResponse)
@limiter.limit(_RL_LIMITS)
async def validate_job_trans_data(request: Request, body: ValidateJobTransRequest) -> ValidateJobTransResponse:
    """Post-upload validation of tbl_job_trans data (interval gaps, empty cells, invalid counts)."""
    prefix = body.destination_prefix.strip().strip("/")
    if unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    project_code = body.project_code.strip()
    if not project_code:
        raise _err(400, "INVALID_PROJECT", "Project code is required.", request)

    selection_names = [
        normalize_plottable_object_path(path)
        for path in body.object_names
        if not unsafe_relative_path(normalize_plottable_object_path(path))
    ]
    object_names: list[str] = []
    for path in body.object_names:
        norm = normalize_plottable_object_path(path)
        if unsafe_relative_path(norm):
            raise _err(400, "INVALID_PATH", f"Invalid object path: {path}", request)
        if is_plottable_csv_object_path(norm, selection_object_names=selection_names):
            object_names.append(norm)

    if not object_names:
        raise _err(400, "NO_CSV_FILES", "No plottable manual-count CSV paths to validate.", request)

    payload = await asyncio.to_thread(
        validate_job_trans_batch,
        project_code=project_code,
        destination_prefix=prefix,
        object_names=object_names,
    )
    return ValidateJobTransResponse(**payload, request_id=_cid(request))


@router.post("/data-visual", response_model=DataVisualResponse)
@limiter.limit(_RL_LIMITS)
async def get_data_visual(request: Request, body: DataVisualRequest) -> DataVisualResponse:
    """Return tbl_job_trans time-series data grouped by movement for line chart rendering."""
    prefix = body.destination_prefix.strip().strip("/")
    if unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    project_code = body.project_code.strip()
    if not project_code:
        raise _err(400, "INVALID_PROJECT", "Project code is required.", request)

    selection_names = [
        normalize_plottable_object_path(path)
        for path in body.object_names
        if not unsafe_relative_path(normalize_plottable_object_path(path))
    ]
    object_names: list[str] = []
    for path in body.object_names:
        norm = normalize_plottable_object_path(path)
        if unsafe_relative_path(norm):
            raise _err(400, "INVALID_PATH", f"Invalid object path: {path}", request)
        if is_plottable_csv_object_path(norm, selection_object_names=selection_names):
            object_names.append(norm)

    if not object_names:
        raise _err(400, "NO_CSV_FILES", "No plottable manual-count CSV paths to visualise.", request)

    trans_ids_by_object_name = None
    if body.trans_ids_by_object_name:
        trans_ids_by_object_name = {
            norm: str(trans_id)
            for path, trans_id in body.trans_ids_by_object_name.items()
            if trans_id
            and (norm := normalize_plottable_object_path(path)) in object_names
        } or None

    try:
        result = await asyncio.to_thread(
            get_data_visual_series,
            project_code=project_code,
            destination_prefix=prefix,
            object_names=object_names,
            trans_ids_by_object_name=trans_ids_by_object_name,
        )
    except Exception as exc:
        logger.exception("data-visual failed request_id=%s", _cid(request))
        if is_infrastructure_error(exc):
            raise _err(503, "DATABASE_UNAVAILABLE", safe_upload_error(exc), request) from exc
        raise

    if not result.get("ok") and is_infrastructure_error_message(result.get("error")):
        raise _err(503, "DATABASE_UNAVAILABLE", str(result.get("error") or ""), request)

    files_out = []
    for f in result.get("files", []):
        series_out = {
            mv: DataVisualMovementSeries(values=s["values"], sudden_drops=s["sudden_drops"])
            for mv, s in f["series"].items()
        }
        files_out.append(
            DataVisualFile(
                object_name=f["object_name"],
                file_name=f["file_name"],
                trans_id=f["trans_id"],
                intervals=f["intervals"],
                nonstandard_time=f.get("nonstandard_time") or [],
                movements=f["movements"],
                series=series_out,
            )
        )

    return DataVisualResponse(
        ok=result.get("ok", False),
        project_code=result.get("project_code", project_code),
        files=files_out,
        request_id=_cid(request),
    )


@router.post("/csv-export-groups", response_model=CsvExportGroupsResponse)
@limiter.limit(_RL_LIMITS)
async def csv_export_groups(request: Request, body: CsvExportGroupsRequest) -> CsvExportGroupsResponse:
    """
    Group already-uploaded CSV paths by their derived BT-* vehicle type (folder in the
    upload path, or the vehicle-name token in the filename). No hardcoded vehicle list —
    the choices returned are whatever valid CSV names/folders were actually uploaded.
    """
    object_names = [
        normalize_plottable_object_path(path)
        for path in body.object_names
        if not unsafe_relative_path(normalize_plottable_object_path(path))
    ]
    groups = group_object_names_by_vehicle_type(object_names)
    return CsvExportGroupsResponse(
        groups=[CsvExportGroup(**group) for group in groups],
        request_id=_cid(request),
    )


def _export_edits_by_object(raw: dict[str, list[CsvExportEdit]]) -> dict[str, list[dict[str, Any]]]:
    """Edits keyed by the same normalized path the export uses for each file."""
    return {
        normalize_plottable_object_path(path): [edit.model_dump() for edit in edits]
        for path, edits in (raw or {}).items()
    }


@router.post("/csv-export")
@limiter.limit(_RL_LIMITS)
def csv_export(request: Request, body: CsvExportRequest) -> Response:
    """
    Download the originally uploaded CSVs for the selected vehicle type(s) as a ZIP.

    ZIP layout (similar to the Data Visual sidebar):
      {projectId}/{locIndex}/{Type} {MM-DD-YYYY} {Mon}/original.csv

    Pass type_codes=["ALL"] (or include ALL) to export every derived type.
    """
    prefix = body.destination_prefix.strip().strip("/")
    if unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    object_names = [
        normalize_plottable_object_path(path)
        for path in body.object_names
        if not unsafe_relative_path(normalize_plottable_object_path(path))
    ]
    wanted_types = {t.strip().upper() for t in body.type_codes if t.strip()}
    if not wanted_types:
        raise _err(400, "NO_TYPES", "Select at least one vehicle type to export.", request)

    groups = group_object_names_by_vehicle_type(object_names)
    export_all = EXPORT_ALL_TYPE_CODE in wanted_types
    if export_all:
        selected_groups = groups
    else:
        selected_groups = [group for group in groups if group["type_code"] in wanted_types]
    selected_object_names = [name for group in selected_groups for name in group["object_names"]]
    if not selected_object_names:
        raise _err(
            404,
            "NO_MATCHING_FILES",
            "No uploaded CSV files match the selected vehicle type(s).",
            request,
        )

    project_code = (body.project_code or "").strip() or "BT"
    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name=settings.gcs_bucket_name,
        destination_prefix=prefix,
        object_names=selected_object_names,
        project_code=project_code,
        edits_by_object=_export_edits_by_object(body.edits_by_object),
    )
    if not included:
        raise _err(
            502,
            "EXPORT_DOWNLOAD_FAILED",
            "Could not retrieve any of the selected files from storage.",
            request,
        )

    filename = build_export_download_filename(
        project_code=project_code,
        type_labels=[group["label"] for group in selected_groups],
        export_all=export_all,
    )

    headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Content-Length": str(len(zip_bytes)),
        "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, X-Export-Skipped-Count",
    }
    if skipped:
        headers["X-Export-Skipped-Count"] = str(len(skipped))
    return Response(content=zip_bytes, media_type="application/zip", headers=headers)


@router.post("/resumable/init", response_model=ResumableInitResponse)
@limiter.limit(_RL_RESUMABLE_INIT)
async def init_resumable_upload(request: Request, body: ResumableInitBody) -> ResumableInitResponse:
    t0 = time.perf_counter()
    bucket_name = settings.gcs_bucket_name

    prefix = body.destination_prefix.strip().strip("/")
    if prefix and unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    name = body.object_name or ""
    if unsafe_relative_path(name):
        raise _err(400, "INVALID_OBJECT_NAME", "Invalid object path.", request)

    if body.size_bytes > _max_file_bytes():
        raise _err(
            400,
            "FILE_TOO_LARGE",
            f"File exceeds max size of {settings.upload_max_file_mb} MB.",
            request,
        )

    blob_name = blob_name_for_upload(prefix, name)
    if unsafe_relative_path(blob_name):
        raise _err(400, "INVALID_BLOB_NAME", "Invalid resulting object name.", request)

    content_type = body.content_type or "application/octet-stream"
    size_bytes = body.size_bytes
    origin = body.upload_origin

    def _open_session() -> str:
        ensure_bucket_exists(bucket_name, for_bt_upload=True)
        return create_resumable_upload_session_url(
            bucket_name,
            blob_name,
            content_type=content_type,
            size=size_bytes,
            origin=origin,
            for_bt_upload=True,
        )

    try:
        upload_url = await asyncio.to_thread(_open_session)
    except Exception as exc:
        _log_event(
            request,
            "resumable_init_failed",
            blob=blob_name,
            error=type(exc).__name__,
            detail=str(exc),
        )
        raise _err(502, "GCS_SESSION_FAILED", "Could not start resumable upload with GCS.", request) from exc

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    _log_event(
        request,
        "resumable_init_ok",
        blob=blob_name,
        size_bytes=body.size_bytes,
        duration_ms=elapsed_ms,
    )

    return ResumableInitResponse(
        upload_url=upload_url,
        bucket=bucket_name,
        object_name=name,
        gcs_uri=f"gs://{bucket_name}/{blob_name}",
        max_file_bytes=_max_file_bytes(),
        request_id=_cid(request),
    )


@router.post("/resumable/init-bulk", response_model=ResumableInitBulkResponse)
@limiter.limit(_RL_RESUMABLE_INIT)
async def init_resumable_upload_bulk(request: Request, body: ResumableInitBulkBody) -> ResumableInitBulkResponse:
    """Open many GCS resumable sessions in one request (fewer browser→API round trips)."""
    t0 = time.perf_counter()
    bucket_name = settings.gcs_bucket_name
    prefix = body.destination_prefix.strip().strip("/")
    if prefix and unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    origin = body.upload_origin
    max_file_bytes = _max_file_bytes()

    def _open_one(item: ResumableInitBulkItem) -> ResumableInitResponse:
        name = item.object_name or ""
        if unsafe_relative_path(name):
            raise ValueError("Invalid object path.")
        if item.size_bytes > max_file_bytes:
            raise ValueError(f"File exceeds max size of {settings.upload_max_file_mb} MB.")
        blob_name = blob_name_for_upload(prefix, name)
        if unsafe_relative_path(blob_name):
            raise ValueError("Invalid resulting object name.")
        content_type = item.content_type or "application/octet-stream"
        ensure_bucket_exists(bucket_name, for_bt_upload=True)
        upload_url = create_resumable_upload_session_url(
            bucket_name,
            blob_name,
            content_type=content_type,
            size=item.size_bytes,
            origin=origin,
            for_bt_upload=True,
        )
        return ResumableInitResponse(
            upload_url=upload_url,
            bucket=bucket_name,
            object_name=name,
            gcs_uri=f"gs://{bucket_name}/{blob_name}",
            max_file_bytes=max_file_bytes,
            request_id=_cid(request),
        )

    bulk_sem = asyncio.Semaphore(max(1, min(16, int(settings.upload_max_concurrent_resumable))))

    async def _open_one_async(item: ResumableInitBulkItem) -> ResumableInitResponse:
        async with bulk_sem:
            return await asyncio.to_thread(_open_one, item)

    try:
        sessions = list(await asyncio.gather(*(_open_one_async(item) for item in body.items)))
    except ValueError as exc:
        raise _err(400, "INVALID_BULK_ITEM", str(exc), request) from exc
    except Exception as exc:
        logger.exception("resumable_init_bulk_failed")
        raise _err(502, "GCS_SESSION_FAILED", "Could not start resumable upload with GCS.", request) from exc

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    _log_event(
        request,
        "resumable_init_bulk_ok",
        count=len(sessions),
        duration_ms=elapsed_ms,
    )
    return ResumableInitBulkResponse(sessions=sessions, request_id=_cid(request))


@router.post("", response_model=UploadResponse)
@limiter.limit(_RL_MULTIPART)
async def upload_files(
    request: Request,
    files: Annotated[list[UploadFile], File(description="All files from the selected folder (paths = relative paths)")],
    destination_prefix: Annotated[str, Form(description="GCS prefix / subfolder path")] = "",
) -> UploadResponse:
    """
    Upload every file from a folder selection to GCS (multipart; legacy / small batches).

    Prefer browser resumable uploads via POST /upload/resumable/init for large folders.
    """
    t0 = time.perf_counter()
    if not files:
        raise _err(400, "NO_FILES", "No files provided.", request)

    bucket_name = settings.gcs_bucket_name
    ensure_bucket_exists(bucket_name, for_bt_upload=True)

    prefix = destination_prefix.strip().strip("/")
    if prefix and unsafe_relative_path(prefix):
        raise _err(400, "INVALID_PREFIX", "Invalid destination prefix.", request)

    total_bytes = 0
    uploaded: list[UploadResult] = []
    skipped: list[str] = []
    errors: list[str] = []

    for file in files:
        name = file.filename or "unknown"

        if unsafe_relative_path(name):
            skipped.append(f"{name}: invalid path (no .. or absolute paths)")
            continue

        try:
            data = await file.read()
            total_bytes += len(data)

            if total_bytes > _max_total_bytes():
                skipped.append(f"{name}: batch exceeds total upload limit ({settings.upload_max_total_mb} MB)")
                continue

            if len(data) > _max_file_bytes():
                skipped.append(f"{name}: exceeds {settings.upload_max_file_mb} MB limit")
                continue

            rel_path = name.lstrip("/").replace("\\", "/")
            blob_name = blob_name_for_upload(prefix, rel_path)

            guessed, _encoding = mimetypes.guess_type(name)
            content_type = guessed or "application/octet-stream"
            gcs_uri = upload_blob(bucket_name, blob_name, data, content_type, for_bt_upload=True)

            uploaded.append(
                UploadResult(
                    filename=name,
                    gcs_path=gcs_uri,
                    size_bytes=len(data),
                )
            )
            _log_event(
                request,
                "multipart_upload_ok",
                filename=name,
                bytes=len(data),
                gcs_uri=gcs_uri,
            )

        except Exception as exc:
            logger.exception("multipart upload failed")
            errors.append(f"{name}: {type(exc).__name__}: {exc}")
            _log_event(
                request,
                "multipart_upload_error",
                filename=name,
                error=type(exc).__name__,
                detail=str(exc),
            )

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    _log_event(
        request,
        "multipart_batch_done",
        uploaded=len(uploaded),
        skipped=len(skipped),
        errors=len(errors),
        total_files=len(files),
        duration_ms=elapsed_ms,
    )

    return UploadResponse(
        uploaded=uploaded,
        skipped=skipped,
        errors=errors,
        total_files=len(files),
        bucket=bucket_name,
    )


def _plot_bulk_payload(body: PlotBulkRequest) -> dict[str, Any]:
    return {
        "destination_prefix": body.destination_prefix,
        "plot_project_code": body.plot_project_code,
        "items": [item.model_dump() for item in body.items],
    }


@router.post("/plot/bulk", response_model=PlotBulkResponse)
@limiter.limit(_RL_PLOT)
async def plot_uploaded_files_bulk(request: Request, body: PlotBulkRequest) -> PlotBulkResponse:
    """Plot many BT files in one sync request (ingestify InsertPubSub for CSV rows)."""
    startup_error = getattr(request.app.state, "ingestify_startup_error", None)
    if startup_error:
        raise _err(503, "INGEST_UNAVAILABLE", f"BT plot unavailable: {startup_error}", request)
    runtime = getattr(request.app.state, "ingestify_runtime", None)
    too_large = plot_bulk_too_large_message(len(body.items))
    if too_large:
        raise _err(
            400,
            "PLOT_BULK_TOO_LARGE",
            too_large,
            request,
        )
    outcome = await execute_bt_plot_bulk_async(
        items=_plot_bulk_payload(body)["items"],
        destination_prefix=body.destination_prefix,
        plot_project_code=body.plot_project_code,
        created_by=resolve_request_created_by(request),
        runtime=runtime,
        run_loc_backfill=body.run_loc_backfill,
    )
    _log_event(
        request,
        "plot_bulk_done",
        total_files=outcome["total_files"],
        plotted=outcome["plotted"],
        failed=outcome["failed"],
        total_inserted=outcome["total_inserted"],
        duration_ms=outcome.get("duration_ms"),
    )
    return PlotBulkResponse(
        total_files=outcome["total_files"],
        plotted=outcome["plotted"],
        failed=outcome["failed"],
        total_inserted=outcome["total_inserted"],
        files=[PlotBulkFileResult(**row) for row in outcome["files"]],
        duration_ms=outcome.get("duration_ms", 0),
        request_id=_cid(request),
    )
