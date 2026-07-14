"""
BT manual-count CSV export.

Groups already-uploaded CSV object_names by their derived BT-* vehicle type
(filename token — same rule used at upload/parse time in bt_parse.py) and
rebuilds a flat ZIP of the original file bytes. Each CSV inside the ZIP is
renamed to include that file's own header Start date.
"""
from __future__ import annotations

import io
import logging
import zipfile
from datetime import date
from pathlib import Path
from typing import Any

from app.bt.bt_parse import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
    parse_csv_header_from_bytes,
)
from app.services.gcs_client import download_blob_bytes
from app.services.upload_paths import blob_name_for_upload
from app.services.vehicle_type_lookup import bt_type_display_name

logger = logging.getLogger(__name__)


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


def format_csv_start_date_for_filename(start_date: date | None) -> str | None:
    """Format a CSV header Start date for use in an exported filename (MM-DD-YYYY)."""
    if not isinstance(start_date, date):
        return None
    return start_date.strftime("%m-%d-%Y")


def export_arcname_with_date(
    object_name: str,
    start_date: date | None,
    used_names: set[str],
) -> str:
    """
    Flat basename for the ZIP entry, with the CSV's own Start date in the name.

    Example: ``26-450017 Bikes-001.csv`` + 2026-05-19 → ``26-450017 Bikes-001 05-19-2026.csv``
    """
    base = Path(object_name.replace("\\", "/")).name
    path = Path(base)
    stem = path.stem
    ext = path.suffix or ".csv"
    date_token = format_csv_start_date_for_filename(start_date)
    candidate = f"{stem} {date_token}{ext}" if date_token else base

    if candidate not in used_names:
        used_names.add(candidate)
        return candidate

    counter = 2
    while True:
        dated_stem = f"{stem} {date_token}" if date_token else stem
        next_name = f"{dated_stem} ({counter}){ext}"
        if next_name not in used_names:
            used_names.add(next_name)
            return next_name
        counter += 1


def build_export_download_filename(
    *,
    project_code: str,
    type_labels: list[str],
) -> str:
    """Build the browser download name, e.g. ``26-450017 BT BIKES Export.zip``."""
    project = (project_code or "").strip() or "BT"
    labels = [label.strip() for label in type_labels if label and label.strip()]
    if len(labels) == 1:
        type_part = labels[0]
    elif len(labels) <= 3:
        type_part = " + ".join(labels)
    else:
        type_part = f"{len(labels)} types"
    return f"{project} {type_part} Export.zip"


def build_csv_export_zip(
    *,
    bucket_name: str,
    destination_prefix: str,
    object_names: list[str],
) -> tuple[bytes, list[str], list[str]]:
    """
    Download each object_name's raw CSV bytes from GCS and bundle them into a flat ZIP.

    Each CSV is renamed to include its own header Start date. Duplicate names get
    ``(2)``, ``(3)``, … suffixes.

    Returns (zip_bytes, included_object_names, skipped_object_names).
    """
    buffer = io.BytesIO()
    included: list[str] = []
    skipped: list[str] = []
    used_arcnames: set[str] = set()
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

            header = parse_csv_header_from_bytes(data)
            parsed_date = header.get("start_date")
            start_date = parsed_date if isinstance(parsed_date, date) else None

            arcname = export_arcname_with_date(object_name, start_date, used_arcnames)
            zf.writestr(arcname, data)
            included.append(object_name)
    return buffer.getvalue(), included, skipped
