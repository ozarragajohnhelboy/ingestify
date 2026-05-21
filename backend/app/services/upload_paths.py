"""Shared path validation for multipart and resumable uploads."""

from __future__ import annotations


def unsafe_relative_path(rel_path: str) -> bool:
    normalized = rel_path.replace("\\", "/").strip().strip("/")
    if not normalized:
        return True
    for part in normalized.split("/"):
        if part in ("", ".", ".."):
            return True
    return False


def blob_name_for_upload(destination_prefix: str, object_name: str) -> str:
    prefix = destination_prefix.strip().strip("/")
    rel_path = object_name.lstrip("/").replace("\\", "/")
    return f"{prefix}/{rel_path}" if prefix else rel_path
