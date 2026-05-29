"""BT upload path helpers (mirrors frontend uploadClassification.js BT flow)."""

from __future__ import annotations

import re
from pathlib import Path

_EXCEL_EXTS = {".xlsx", ".xls", ".xlsm"}
_LOCATIONS_LIST_RE = re.compile(r"\blocations?\s*list\b", re.IGNORECASE)
_FLOWED_CSV_RE = re.compile(r"/flowed/csv/", re.IGNORECASE)


def normalize_object_path(object_name: str) -> str:
    return (object_name or "").replace("\\", "/").strip()


def is_locations_list_excel(file_name: str, ext: str) -> bool:
    if ext not in _EXCEL_EXTS:
        return False
    searchable = re.sub(r"[^a-z0-9]+", " ", file_name.lower())
    return bool(_LOCATIONS_LIST_RE.search(searchable))


def is_legacy_manual_count_csv_path(path: str) -> bool:
    norm = normalize_object_path(path)
    parts = norm.split("/")
    return (
        norm.startswith("Manual-counts/")
        and len(parts) == 3
        and parts[-1].lower().endswith(".csv")
    )


def is_legacy_locations_list_path(path: str) -> bool:
    norm = normalize_object_path(path)
    parts = norm.split("/")
    if len(parts) != 2 or not norm.startswith("Manual-counts/"):
        return False
    name = parts[-1]
    ext = Path(name).suffix.lower()
    return is_locations_list_excel(name, ext)


def is_bt_flowed_csv_path(path: str) -> bool:
    norm = normalize_object_path(path)
    return bool(_FLOWED_CSV_RE.search(norm)) and norm.lower().endswith(".csv")


def is_bt_locations_list_path(path: str) -> bool:
    norm = normalize_object_path(path)
    name = Path(norm).name
    ext = Path(name).suffix.lower()
    return is_locations_list_excel(name, ext)


def classify_bt_plot_path(object_name: str) -> str | None:
    """Return 'excel' for Locations List, 'csv' for plottable manual-count CSVs, or None."""
    path = normalize_object_path(object_name)
    if is_bt_locations_list_path(path) or is_legacy_locations_list_path(path):
        return "excel"
    if is_bt_flowed_csv_path(path) or is_legacy_manual_count_csv_path(path):
        return "csv"
    return None


def is_valid_bt_csv_validation_path(object_name: str) -> bool:
    """Paths eligible for pre-upload CSV content validation."""
    path = normalize_object_path(object_name)
    return is_bt_flowed_csv_path(path) or is_legacy_manual_count_csv_path(path)


def is_plottable_csv_object_path(object_name: str) -> bool:
    """CSV paths eligible for validate-job-trans / data-visual."""
    return classify_bt_plot_path(object_name) == "csv"


def normalize_plottable_object_path(object_name: str) -> str:
    return normalize_object_path(object_name).lstrip("/")
