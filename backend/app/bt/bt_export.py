"""
BT manual-count CSV export.

Groups already-uploaded CSV object_names by their derived BT-* vehicle type
(folder-in-path first, then filename token — same rule used at upload/parse
time in bt_parse.py) and rebuilds a ZIP of the original files, preserving
each file's original relative path. Same-named files that were uploaded
under different vehicle-type folders keep their own folder in the ZIP, so
they never collide.
"""
from __future__ import annotations

import io
import logging
import zipfile
from typing import Any

from app.bt.bt_parse import csv_type_code_for_folder, manual_count_folder_from_object_name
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


def build_csv_export_zip(
    *,
    bucket_name: str,
    destination_prefix: str,
    object_names: list[str],
) -> tuple[bytes, list[str], list[str]]:
    """
    Download each object_name's raw CSV bytes from GCS and bundle them into a ZIP.

    The ZIP entry path is the file's original relative object_name — this is what
    restores the original folder layout (and keeps same-named files from different
    source folders apart) on export.

    Returns (zip_bytes, included_object_names, skipped_object_names).
    """
    buffer = io.BytesIO()
    included: list[str] = []
    skipped: list[str] = []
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
            arcname = object_name.replace("\\", "/").lstrip("/")
            zf.writestr(arcname, data)
            included.append(object_name)
    return buffer.getvalue(), included, skipped
