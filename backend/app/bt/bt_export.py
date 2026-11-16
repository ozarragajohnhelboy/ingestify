"""
BT manual-count CSV export.

Groups uploaded CSV object_names by derived BT-* vehicle type and builds a ZIP.

Two layouts (export-only):

**Structured** (usual deliverable — ``…/Flowed/…`` or ``Manual-counts/…``):

  {projectId}/{locIndex}/{Type}/basename.csv
    e.g. 26-450017/001/Bikes/26-450017 Bikes-001.csv

**Unstructured** (unusual Day / freeform trees — no Flowed/Manual-counts):

  mirrors the uploaded relative path (same folders the user picked)

In both modes, GCS re-upload suffixes like ``(16)`` are stripped from the ZIP
basename only. In-app / GCS names stay unchanged.
"""
from __future__ import annotations

import io
import logging
import zipfile
from datetime import date
from pathlib import Path
from typing import Any

from app.bt.bt_export_edits import apply_count_edits_to_csv
from app.bt.bt_parse import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
    parse_manual_count_location_index,
)
from app.bt.bt_paths import logical_plot_object_name, normalize_object_path
from app.services.gcs_client import download_blob_bytes
from app.services.upload_paths import blob_name_for_upload
from app.services.vehicle_type_lookup import bt_type_display_name

logger = logging.getLogger(__name__)

# Special type_code meaning "every group" (frontend All option).
EXPORT_ALL_TYPE_CODE = "ALL"

EXPORT_LAYOUT_STRUCTURED = "structured"
EXPORT_LAYOUT_MIRROR = "mirror"


def vehicle_type_for_object_name(object_name: str) -> tuple[str | None, str | None]:
    """Return (type_code, label) derived from the file's folder or filename token."""
    folder = manual_count_folder_from_object_name(object_name)
    if not folder:
        return None, None
    type_code = csv_type_code_for_folder(folder)
    if not type_code:
        return None, None
    return type_code, bt_type_display_name(type_code)


def group_object_names_by_vehicle_type(object_names: list[str]) -> list[dict[str, Any]]:
    """
    Group uploaded CSV object_names by their derived BT-* vehicle type.

    Purely name-derived — no hardcoded vehicle list. Whatever valid CSV names/
    folders were actually uploaded determine the available export choices.
    """
    groups: dict[str, dict[str, Any]] = {}
    for object_name in object_names:
        type_code, label = vehicle_type_for_object_name(object_name)
        if not type_code:
            continue
        entry = groups.setdefault(
            type_code,
            {"type_code": type_code, "label": label or type_code, "object_names": []},
        )
        entry["object_names"].append(object_name)

    ordered = sorted(groups.values(), key=lambda g: g["label"])
    for group in ordered:
        group["file_count"] = len(group["object_names"])
    return ordered


def is_structured_bt_export_path(object_name: str) -> bool:
    """True for usual deliverable paths (Flowed / Manual-counts)."""
    norm = normalize_object_path(object_name).lower().lstrip("/")
    if not norm:
        return False
    padded = f"/{norm}"
    return "/flowed/" in padded or padded.startswith("/manual-counts/") or "/manual-counts/" in padded


def resolve_export_zip_layout(object_names: list[str]) -> str:
    """
    Batch layout for a ZIP:

    - ``structured`` — any path under Flowed/ or Manual-counts/ (classic nest)
    - ``mirror`` — unusual / Day-folder trees (keep uploaded relative paths)
    """
    for name in object_names or []:
        if is_structured_bt_export_path(name):
            return EXPORT_LAYOUT_STRUCTURED
    return EXPORT_LAYOUT_MIRROR


def export_type_folder_base(type_code: str | None, display_label: str | None = None) -> str:
    """Human folder name for a type: BT-BIKES → Bikes (not 'BT BIKES')."""
    code = (type_code or "").strip().upper()
    if code.startswith("BT-"):
        return code[3:].replace("-", " ").title() or "Other"
    if display_label:
        cleaned = display_label.strip()
        if cleaned.upper().startswith("BT "):
            cleaned = cleaned[3:].strip()
        if cleaned:
            return cleaned.replace("-", " ").title()
    return "Other"


def format_csv_start_date_for_folder(start_date: date | None) -> str | None:
    """MM-DD-YYYY for structured dated type folders."""
    if not isinstance(start_date, date):
        return None
    return start_date.strftime("%m-%d-%Y")


def format_csv_weekday_short(start_date: date | None) -> str | None:
    """Mon / Tue / Wed … for structured dated type folders."""
    if not isinstance(start_date, date):
        return None
    return start_date.strftime("%a")


def export_dated_type_folder_name(type_base: str, start_date: date | None) -> str:
    """
    Vehicle-type folder with date + weekday from the CSV Start Date header.

    Example: ``Bikes 05-19-2026 Mon``
    """
    base = (type_base or "Other").strip() or "Other"
    date_token = format_csv_start_date_for_folder(start_date)
    day_token = format_csv_weekday_short(start_date)
    if date_token and day_token:
        return f"{base} {date_token} {day_token}"
    if date_token:
        return f"{base} {date_token}"
    return base


def _unique_arcname(candidate: str, used_names: set[str]) -> str:
    if candidate not in used_names:
        used_names.add(candidate)
        return candidate

    parent = str(Path(candidate).parent).replace("\\", "/")
    if parent in (".", ""):
        parent = ""
    stem = Path(candidate).stem
    ext = Path(candidate).suffix or ".csv"
    counter = 2
    while True:
        leaf = f"{stem} ({counter}){ext}"
        next_name = f"{parent}/{leaf}" if parent else leaf
        if next_name not in used_names:
            used_names.add(next_name)
            return next_name
        counter += 1


def export_zip_arcname_structured(
    *,
    project_code: str,
    object_name: str,
    start_date: date | None,
    used_names: set[str],
) -> str:
    """
    Classic nest (no date in type folder):

      {projectId}/{locIndex}/{Type}/basename.csv
    """
    del start_date  # date was tried in the folder name; kept off for cleaner ZIPs
    project = (project_code or "").strip() or "BT"
    basename = Path(logical_plot_object_name(object_name)).name
    loc = parse_manual_count_location_index(basename) or "unknown"
    type_code, label = vehicle_type_for_object_name(object_name)
    type_folder = export_type_folder_base(type_code, label)
    return _unique_arcname(f"{project}/{loc}/{type_folder}/{basename}", used_names)


def export_zip_arcname_mirror(
    *,
    object_name: str,
    used_names: set[str],
) -> str:
    """Uploaded relative path with GCS append stripped on the basename."""
    candidate = logical_plot_object_name(object_name).replace("\\", "/").lstrip("/")
    if not candidate:
        candidate = "export.csv"
    return _unique_arcname(candidate, used_names)


def export_zip_arcname(
    *,
    object_name: str,
    used_names: set[str],
    project_code: str = "",
    start_date: date | None = None,
    layout: str | None = None,
) -> str:
    """
    Pick ZIP entry path from layout.

    ``layout`` defaults from ``object_name`` alone when omitted
    (structured path → nest, else mirror). Prefer batch
    ``resolve_export_zip_layout`` at the ZIP builder.
    """
    mode = layout or (
        EXPORT_LAYOUT_STRUCTURED
        if is_structured_bt_export_path(object_name)
        else EXPORT_LAYOUT_MIRROR
    )
    if mode == EXPORT_LAYOUT_STRUCTURED:
        return export_zip_arcname_structured(
            project_code=project_code,
            object_name=object_name,
            start_date=start_date,
            used_names=used_names,
        )
    return export_zip_arcname_mirror(object_name=object_name, used_names=used_names)


def build_export_download_filename(
    *,
    project_code: str,
    type_labels: list[str],
    export_all: bool = False,
) -> str:
    """Build the browser download name, e.g. ``26-450017 Bikes Export.zip``."""
    project = (project_code or "").strip() or "BT"
    if export_all:
        return f"{project} All Export.zip"
    labels = [label.strip() for label in type_labels if label and label.strip()]
    short = []
    for label in labels:
        cleaned = label[3:].strip() if label.upper().startswith("BT ") else label
        short.append(cleaned.replace("-", " ").title() if cleaned.isupper() or "-" in cleaned else cleaned)
    if len(short) == 1:
        type_part = short[0]
    elif len(short) <= 3:
        type_part = " + ".join(short)
    else:
        type_part = f"{len(short)} types"
    return f"{project} {type_part} Export.zip"


def build_csv_export_zip(
    *,
    bucket_name: str,
    destination_prefix: str,
    object_names: list[str],
    project_code: str = "",
    edits_by_object: dict[str, list[dict[str, Any]]] | None = None,
) -> tuple[bytes, list[str], list[str]]:
    """
    Download each object_name's raw CSV bytes from GCS into a ZIP.

    ``edits_by_object`` lays All Flow hand-edited counts over a file's own
    cells. The template and every other cell stay as uploaded.

    Layout is chosen once per batch (structured nest vs mirror upload paths).
    GCS ``(N)`` is stripped on export basenames only.

    Returns (zip_bytes, included_object_names, skipped_object_names).
    """
    buffer = io.BytesIO()
    included: list[str] = []
    skipped: list[str] = []
    used_arcnames: set[str] = set()
    layout = resolve_export_zip_layout(object_names)
    with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for object_name in object_names:
            blob_name = blob_name_for_upload(destination_prefix, object_name)
            try:
                data = download_blob_bytes(bucket_name, blob_name, for_bt_upload=True)
            except Exception:
                logger.warning(
                    "csv_export_download_failed object_name=%s blob_name=%s",
                    object_name,
                    blob_name,
                    exc_info=True,
                )
                skipped.append(object_name)
                continue

            arcname = export_zip_arcname(
                object_name=object_name,
                used_names=used_arcnames,
                project_code=project_code,
                layout=layout,
            )
            zf.writestr(arcname, apply_count_edits_to_csv(data, (edits_by_object or {}).get(object_name) or []))
            included.append(object_name)
    return buffer.getvalue(), included, skipped
