"""Map TRJ file folders to the location IDs the user typed.

The UI fills location fields from folder names (004, 005, …) in natural order.
If the user edits a field, only that ID changes. Files from the original folder
still belong to that field.
"""
from __future__ import annotations

import re
from typing import Any

_PROJECT_CODE = re.compile(
    r"(?<![0-9A-Za-z])([0-9A-Za-z]{2}-[0-9A-Za-z]{6})(?:-(\d{1,4}))?(?![0-9A-Za-z])"
)
_STANDALONE_ID = re.compile(r"(?<!\d)(\d{6}|\d{3})(?!\d)")
# Immediate child, grandchild, and great-grandchild under the selected project.
LOCATION_ID_FOLDER_LAYERS = 3


def _suffix_location_id(suffix: str) -> str:
    return suffix.zfill(3) if len(suffix) < 3 else suffix


def location_ids_from_text(text: str | None) -> list[str]:
    """Location / custom IDs named in one piece of text. The project code itself is not an ID."""
    ids: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        suffix = match.group(2)
        if suffix:
            ids.append(_suffix_location_id(suffix))
        return " "

    rest = _PROJECT_CODE.sub(_replace, str(text or ""))
    for match in _STANDALONE_ID.finditer(rest):
        ids.append(match.group(1))
    return list(dict.fromkeys(ids))


def _path_segments(path: str | None) -> list[str]:
    return [part for part in str(path or "").replace("\\", "/").split("/") if part.strip()]


def _folder_of_file(relative_path: str | None) -> str:
    return "/".join(_path_segments(relative_path)[:-1])


def location_folder_under_prefix(folder_parts: list[str] | None) -> str | None:
    """Relative folder used to read a location ID, up to 3 layers under the selected project."""
    layers = [str(part).strip() for part in (folder_parts or []) if str(part).strip()]
    layers = layers[:LOCATION_ID_FOLDER_LAYERS]
    if not layers:
        return None
    for depth in range(len(layers), 0, -1):
        if location_ids_from_text(layers[depth - 1]):
            return "/".join(layers[:depth])
    return layers[0]


def deepest_folder_ids(folder_path: str | None) -> list[str]:
    segments = _path_segments(folder_path)
    for part in reversed(segments):
        ids = location_ids_from_text(part)
        if ids:
            return ids
    return []


def ordered_folder_location_ids(file_paths: list[str] | None) -> list[str]:
    """Original folder IDs across TRJ file paths, in the same order as the UI fields."""
    ids: list[str] = []
    for path in file_paths or []:
        ids.extend(deepest_folder_ids(_folder_of_file(path) or path))
    unique = list(dict.fromkeys(ids))
    return sorted(unique, key=lambda value: (int(value) if value.isdigit() else value, value))


def folder_loc_index_for_path(file_path: str | None, ordered_original_ids: list[str] | None) -> int | None:
    """Which UI location field this file belongs to, by its original folder ID."""
    ordered = list(ordered_original_ids or [])
    if not ordered:
        return None
    pulled = deepest_folder_ids(_folder_of_file(file_path) or file_path)
    if not pulled:
        return None
    try:
        return ordered.index(pulled[0])
    except ValueError:
        return None


def loc_assignment_for_file(
    object_name: str,
    ordered_original_ids: list[str],
    loc_ids_by_zone: dict[int, Any] | None,
) -> tuple[Any, dict[int, Any]]:
    """loc_id and loc_ids_by_zone so this file is stored under the user's ID for its folder."""
    loc_ids_by_zone = dict(loc_ids_by_zone or {})
    fallback = loc_ids_by_zone.get(0)
    index = folder_loc_index_for_path(object_name, ordered_original_ids)
    folder_loc = loc_ids_by_zone.get(index, fallback) if index is not None else fallback
    if folder_loc is None:
        return fallback, loc_ids_by_zone
    mapped = {zone: folder_loc for zone in loc_ids_by_zone} or {0: folder_loc}
    return folder_loc, mapped
