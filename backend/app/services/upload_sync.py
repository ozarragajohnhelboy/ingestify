"""Compare planned BT uploads against GCS + optional orphan cleanup."""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.bt.bt_persist import find_csv_trans_id_by_object_for_project
from app.services.upload_paths import blob_name_for_upload, unsafe_relative_path

logger = logging.getLogger(__name__)

def is_managed_upload_path(object_name: str) -> bool:
    """Paths included in BT upload sync/diff (legacy folders + preserved original paths)."""
    norm = object_name.replace("\\", "/").lstrip("/")
    if not norm:
        return False
    return not unsafe_relative_path(norm)


def normalize_object_name(object_name: str) -> str:
    return object_name.replace("\\", "/").lstrip("/")


def normalize_prefix(prefix: str) -> str:
    return prefix.strip().replace("\\", "/").strip("/")


def _blob_md5_hex(blob: Any) -> str:
    """GCS object MD5 as lowercase hex. Accepts base64 (real GCS) or raw hex."""
    import base64

    raw = getattr(blob, "md5_hash", None)
    if not raw:
        return ""
    if isinstance(raw, str):
        text = raw.strip().lower()
        if len(text) == 32 and all(ch in "0123456789abcdef" for ch in text):
            return text
        try:
            return base64.b64decode(raw).hex()
        except Exception:
            return ""
    if isinstance(raw, (bytes, bytearray)):
        if len(raw) == 16:
            return bytes(raw).hex()
        try:
            return base64.b64decode(raw).hex()
        except Exception:
            return ""
    return ""


def _list_blobs_under_prefix(
    client: Any,
    bucket_name: str,
    blob_prefix: str,
    *,
    relative_root: str,
) -> dict[str, dict[str, Any]]:
    """List blobs under blob_prefix. Names are relative to destination prefix, not the subfolder."""
    out: dict[str, dict[str, Any]] = {}
    root = relative_root if relative_root.endswith("/") else f"{relative_root}/"
    root_len = len(root)
    for blob in client.list_blobs(bucket_name, prefix=blob_prefix):
        name = str(blob.name)
        if name.endswith("/"):
            continue
        if name.startswith(root):
            rel = name[root_len:]
        elif name.startswith(blob_prefix):
            rel = name[len(blob_prefix) :]
        else:
            rel = name
        if not is_managed_upload_path(rel):
            continue
        out[normalize_object_name(rel)] = {
            "size_bytes": int(blob.size or 0),
            "md5_hex": _blob_md5_hex(blob),
        }
    return out


def _sizes_from_meta(meta: dict[str, dict[str, Any]]) -> dict[str, int]:
    return {name: int(item.get("size_bytes") or 0) for name, item in meta.items()}


def list_managed_object_meta(bucket_name: str, destination_prefix: str) -> dict[str, dict[str, Any]]:
    """Return relative object_name -> {size_bytes, md5_hex} under prefix."""
    from app.services.gcs_client import get_gcs_client

    prefix = normalize_prefix(destination_prefix)
    if not prefix:
        return {}

    blob_prefix = f"{prefix}/"
    client = get_gcs_client(for_bt_upload=True)
    return _list_blobs_under_prefix(client, bucket_name, blob_prefix, relative_root=blob_prefix)


def list_managed_objects(bucket_name: str, destination_prefix: str) -> dict[str, int]:
    """Return relative object_name -> size_bytes for all managed blobs under prefix."""
    return _sizes_from_meta(list_managed_object_meta(bucket_name, destination_prefix))


def list_managed_object_meta_for_planned(
    bucket_name: str,
    destination_prefix: str,
    planned_paths: list[str],
) -> dict[str, dict[str, Any]]:
    """List GCS only under directories touched by planned_paths."""
    from app.services.gcs_client import get_gcs_client

    prefix = normalize_prefix(destination_prefix)
    if not prefix:
        return {}

    dirs: set[str] = set()
    for raw in planned_paths:
        norm = normalize_object_name(raw)
        if not norm or unsafe_relative_path(norm):
            continue
        if "/" in norm:
            dirs.add(norm.rsplit("/", 1)[0])
        else:
            dirs.add("")

    client = get_gcs_client(for_bt_upload=True)
    merged: dict[str, dict[str, Any]] = {}
    relative_root = f"{prefix}/"
    for dir_part in sorted(dirs, key=len):
        blob_prefix = f"{prefix}/{dir_part}/" if dir_part else relative_root
        merged.update(
            _list_blobs_under_prefix(
                client,
                bucket_name,
                blob_prefix,
                relative_root=relative_root,
            )
        )
    return merged


def list_managed_objects_for_planned(
    bucket_name: str,
    destination_prefix: str,
    planned_paths: list[str],
) -> dict[str, int]:
    """List GCS only under directories touched by planned_paths (faster than full prefix)."""
    return _sizes_from_meta(
        list_managed_object_meta_for_planned(bucket_name, destination_prefix, planned_paths)
    )


_APPEND_SUFFIX_RE = re.compile(r"^(.+)\((\d+)\)$")


def _split_object_path(object_name: str) -> tuple[str, str]:
    norm = normalize_object_name(object_name)
    if "/" in norm:
        dir_part, filename = norm.rsplit("/", 1)
        return dir_part, filename
    return "", norm


def _appendable_stem_ext(filename: str) -> tuple[str, str]:
    dot = filename.rfind(".")
    if dot >= 0:
        stem, ext = filename[:dot], filename[dot:]
    else:
        stem, ext = filename, ""
    match = _APPEND_SUFFIX_RE.match(stem)
    base_stem = match.group(1) if match else stem
    return base_stem, ext


def resolve_gcs_append_path(planned_path: str, taken: set[str]) -> str:
    """Next free object path: keep planned_path when unused, else base(n).ext."""
    norm = normalize_object_name(planned_path)
    if norm not in taken:
        return norm

    dir_part, filename = _split_object_path(norm)
    base_stem, ext = _appendable_stem_ext(filename)
    n = 1
    while True:
        candidate_name = f"{base_stem}({n}){ext}"
        candidate = f"{dir_part}/{candidate_name}" if dir_part else candidate_name
        candidate = normalize_object_name(candidate)
        if candidate not in taken:
            return candidate
        n += 1


def build_upload_path_plan(
    planned_paths: list[str],
    existing: dict[str, int],
) -> tuple[dict[str, str], list[dict[str, Any]]]:
    """
  Map each planned path to its GCS object_name (append suffix when taken).
  Returns (path_map planned->upload, ordered append_renames for planned != upload).
  """
    taken = set(existing.keys())
    path_map: dict[str, str] = {}
    append_renames: list[dict[str, Any]] = []

    for raw in planned_paths:
        norm = normalize_object_name(raw)
        if not norm or unsafe_relative_path(norm) or not is_managed_upload_path(norm):
            continue
        upload_as = resolve_gcs_append_path(norm, taken)
        path_map[norm] = upload_as
        if upload_as != norm:
            append_renames.append(
                {
                    "planned_path": norm,
                    "upload_path": upload_as,
                }
            )
        taken.add(upload_as)

    return path_map, append_renames


def compute_upload_diff(
    *,
    destination_prefix: str,
    planned_paths: list[str],
) -> dict[str, Any]:
    """Classify planned uploads vs objects already in GCS under destination_prefix."""
    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    prefix = normalize_prefix(destination_prefix)

    planned = sorted(
        {
            normalize_object_name(p)
            for p in planned_paths
            if p and not unsafe_relative_path(p) and is_managed_upload_path(p)
        }
    )
    if not prefix:
        existing_meta: dict[str, dict[str, Any]] = {}
    elif planned:
        existing_meta = list_managed_object_meta_for_planned(bucket, prefix, planned_paths)
    else:
        existing_meta = list_managed_object_meta(bucket, prefix)

    existing = _sizes_from_meta(existing_meta)
    planned_set = set(planned)
    existing_set = set(existing)

    new_files = sorted(planned_set - existing_set)
    overwrite_names = sorted(planned_set & existing_set)
    removed_names = sorted(existing_set - planned_set)

    def _entry(name: str) -> dict[str, Any]:
        meta = existing_meta.get(name) or {}
        return {
            "object_name": name,
            "blob_name": blob_name_for_upload(prefix, name),
            "size_bytes": int(meta.get("size_bytes") or 0),
            "md5_hex": str(meta.get("md5_hex") or ""),
        }

    path_map, append_renames = build_upload_path_plan(planned_paths, existing)
    for rename in append_renames:
        rename["blob_name"] = blob_name_for_upload(prefix, rename["upload_path"])

    return {
        "bucket": bucket,
        "prefix": prefix,
        "new_files": new_files,
        "overwrites": [_entry(n) for n in overwrite_names],
        "removed": [_entry(n) for n in removed_names],
        "existing_paths": sorted(existing_set),
        "existing_objects": [_entry(n) for n in sorted(existing_set)],
        "upload_path_map": path_map,
        "append_renames": append_renames,
    }


def _delete_csv_plot(conn: Any, *, project_code: str, object_name: str) -> bool:
    trans_id = find_csv_trans_id_by_object_for_project(
        conn, project_code=project_code, object_name=object_name
    )
    if not trans_id:
        return False
    conn.execute(
        text("DELETE FROM tbl_job_trans WHERE trans_id = CAST(:tid AS uuid)"),
        {"tid": trans_id},
    )
    conn.execute(
        text("DELETE FROM dim_job_trans WHERE trans_id = CAST(:tid AS uuid)"),
        {"tid": trans_id},
    )
    return True


def remove_orphan_objects(
    *,
    destination_prefix: str,
    object_names: list[str],
    project_code: str | None = None,
) -> dict[str, Any]:
    """Delete GCS blobs and plotted CSV rows for paths no longer in the user's selection."""
    from app.services.gcs_client import delete_blob

    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    prefix = normalize_prefix(destination_prefix)
    code = (project_code or "").strip()

    deleted_gcs: list[str] = []
    deleted_db: list[str] = []
    skipped: list[str] = []
    errors: list[str] = []

    engine = get_engine()
    unique_names = sorted(
        {
            normalize_object_name(n)
            for n in object_names
            if n and not unsafe_relative_path(n) and is_managed_upload_path(n)
        }
    )

    for object_name in unique_names:
        blob_name = blob_name_for_upload(prefix, object_name)
        try:
            delete_blob(bucket, blob_name, for_bt_upload=True)
            deleted_gcs.append(object_name)
        except Exception as exc:
            errors.append(f"{object_name}: GCS delete failed — {exc}")
            continue

        if not code or not object_name.lower().endswith(".csv"):
            continue

        file_name = Path(object_name).name
        if engine is None:
            skipped.append(f"{object_name}: DB not configured")
            continue

        try:
            with engine.begin() as conn:
                if _delete_csv_plot(conn, project_code=code, object_name=object_name):
                    deleted_db.append(object_name)
        except Exception as exc:
            errors.append(f"{object_name}: DB delete failed — {exc}")

    return {
        "deleted_gcs": deleted_gcs,
        "deleted_db": deleted_db,
        "skipped_db": skipped,
        "errors": errors,
    }
