"""BT upload path helpers (mirrors frontend uploadClassification.js BT flow)."""

from __future__ import annotations

import re
from pathlib import Path

_EXCEL_EXTS = {".xlsx", ".xls", ".xlsm"}
_LOCATIONS_LIST_RE = re.compile(r"\blocations?\s*list\b", re.IGNORECASE)
_FLOWED_CSV_FOLDER_RE = re.compile(r"/flowed/csv/", re.IGNORECASE)
_PROJECT_CODE_RE = re.compile(r"\d{2}-\d{6}")
_MANUAL_COUNT_FILENAME_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bttst\b", re.IGNORECASE), "TTST"),
    (re.compile(r"\bduals?\b", re.IGNORECASE), "DUALS"),
    (re.compile(r"\b(?:trucks?|ht)\b", re.IGNORECASE), "TRUCKS"),
    (re.compile(r"\bbus(?:es)?\b", re.IGNORECASE), "BUSES"),
    (re.compile(r"\b(?:peds?|pedestrian)\b", re.IGNORECASE), "PEDS"),
    (re.compile(r"\bbikes?\b", re.IGNORECASE), "BIKES"),
    (re.compile(r"\bcars?\b", re.IGNORECASE), "CARS"),
    (re.compile(r"\btotals?\b", re.IGNORECASE), "TOTALS"),
    (re.compile(r"\brtor\b", re.IGNORECASE), "RTOR"),
    (re.compile(r"\bc[\s-]?e[\s-]?scooter\b", re.IGNORECASE), "C-E-SCOOTER"),
    (re.compile(r"\bc[\s-]?scooter\b", re.IGNORECASE), "C-SCOOTER"),
    (re.compile(r"\be[\s-]?scooter\b", re.IGNORECASE), "E-SCOOTER"),
    (re.compile(r"\bscooter\b", re.IGNORECASE), "SCOOTER"),
    (re.compile(r"\bgolf[\s-]?cart\b", re.IGNORECASE), "GOLF-CART"),
    (re.compile(r"\bothers?\b", re.IGNORECASE), "OTHERS"),
    *(
        (re.compile(rf"\bclass\s*{n}\b", re.IGNORECASE), f"CLASS-{n}")
        for n in range(1, 14)
    ),
)


def normalize_object_path(object_name: str) -> str:
    return (object_name or "").replace("\\", "/").strip()


def is_locations_list_excel(file_name: str, ext: str) -> bool:
    if ext not in _EXCEL_EXTS:
        return False
    searchable = re.sub(r"[^a-z0-9]+", " ", file_name.lower())
    return bool(_LOCATIONS_LIST_RE.search(searchable))


def manual_count_folder_from_filename(file_name: str) -> str | None:
    """Infer Cars/Bikes/… from a manual-count CSV basename (File(s) upload)."""
    if not file_name.lower().endswith(".csv"):
        return None
    if not _PROJECT_CODE_RE.search(file_name):
        return None
    searchable = re.sub(r"[^a-z0-9]+", " ", Path(file_name).stem.lower())
    for pattern, folder in _MANUAL_COUNT_FILENAME_RULES:
        if pattern.search(searchable):
            return folder
    return None


def is_bt_flowed_csv_path(path: str) -> bool:
    """CSV under any …/Flowed/csv/… segment (not other Flowed subfolders)."""
    norm = normalize_object_path(path)
    return bool(_FLOWED_CSV_FOLDER_RE.search(norm)) and norm.lower().endswith(".csv")


def is_bt_any_csv_path(path: str) -> bool:
    norm = normalize_object_path(path)
    return norm.lower().endswith(".csv")


def resolve_bt_manual_count_csv_scope(object_names: list[str]) -> str:
    """
    Flowed/csv-first scope for a batch of uploaded paths.
    - flowed: at least one CSV under Flowed/csv/ → only those CSVs
    - all_csv: no Flowed/csv/ CSV → every .csv in the batch
    """
    norms = [normalize_object_path(p) for p in object_names if p]
    if any(is_bt_flowed_csv_path(n) for n in norms):
        return "flowed"
    return "all_csv"


def is_bt_scoped_csv_path(path: str, scope: str) -> bool:
    if scope == "flowed":
        return is_bt_flowed_csv_path(path)
    return is_bt_any_csv_path(path)


def filter_bt_scoped_csv_paths(object_names: list[str]) -> list[str]:
    scope = resolve_bt_manual_count_csv_scope(object_names)
    out: list[str] = []
    for raw in object_names:
        norm = normalize_object_path(raw)
        if is_bt_scoped_csv_path(norm, scope):
            out.append(norm)
    return out


def is_bt_manual_count_csv_path(path: str) -> bool:
    """
    Legacy single-path check (no batch context).

    Accepts:
    - …/Flowed/csv/…/*.csv
    - Manual-counts/<Type>/<file>.csv (legacy layout)
    - Any path whose basename matches NN-NNNNNN + Cars/Bikes/… (folder upload keeps tree)
    """
    norm = normalize_object_path(path)
    if not norm.lower().endswith(".csv"):
        return False
    if _FLOWED_CSV_FOLDER_RE.search(norm):
        return True
    parts = norm.split("/")
    if (
        norm.startswith("Manual-counts/")
        and len(parts) == 3
        and parts[-1].lower().endswith(".csv")
    ):
        return True
    return manual_count_folder_from_filename(Path(norm).name) is not None


def is_legacy_manual_count_csv_path(path: str) -> bool:
    """Back-compat alias; prefer is_bt_manual_count_csv_path."""
    return is_bt_manual_count_csv_path(path)


def is_legacy_locations_list_path(path: str) -> bool:
    norm = normalize_object_path(path)
    parts = norm.split("/")
    if len(parts) != 2 or not norm.startswith("Manual-counts/"):
        return False
    name = parts[-1]
    ext = Path(name).suffix.lower()
    return is_locations_list_excel(name, ext)


_GCS_APPEND_SUFFIX_RE = re.compile(r"\(\d+\)$")


def normalize_plot_object_name(object_name: str) -> str:
    """Normalize a plotted CSV object path for dim_job_trans.payload.object_name lookups."""
    return normalize_object_path(object_name).lstrip("/")


def logical_plot_object_name(object_name: str) -> str:
    """Strip GCS re-upload suffix e.g. Cars-001(2).csv → Cars-001.csv for DB identity."""
    norm = normalize_plot_object_name(object_name)
    slash = norm.rfind("/")
    if slash >= 0:
        dir_part, filename = norm[:slash], norm[slash + 1 :]
    else:
        dir_part, filename = "", norm
    stem = Path(filename).stem
    ext = Path(filename).suffix
    logical_stem = _GCS_APPEND_SUFFIX_RE.sub("", stem)
    logical_filename = f"{logical_stem}{ext}"
    return f"{dir_part}/{logical_filename}" if dir_part else logical_filename


def is_bt_export_csv_path(path: str) -> bool:
    """Legacy helper — Export/ CSVs are not used for plot scope (see is_bt_flowed_csv_path)."""
    norm = normalize_object_path(path)
    return bool(re.search(r"/export/", norm, re.IGNORECASE)) and norm.lower().endswith(".csv")


def is_bt_locations_list_path(path: str) -> bool:
    norm = normalize_object_path(path)
    name = Path(norm).name
    ext = Path(name).suffix.lower()
    return is_locations_list_excel(name, ext)


def classify_bt_plot_path(
    object_name: str,
    *,
    selection_object_names: list[str] | None = None,
) -> str | None:
    """Return 'excel' for Locations List, 'csv' for scoped manual-count CSVs, or None."""
    path = normalize_object_path(object_name)
    if is_bt_locations_list_path(path) or is_legacy_locations_list_path(path):
        return "excel"
    if selection_object_names is not None:
        scope = resolve_bt_manual_count_csv_scope(selection_object_names)
        if is_bt_scoped_csv_path(path, scope):
            return "csv"
        return None
    if is_bt_manual_count_csv_path(path):
        return "csv"
    return None


def is_valid_bt_csv_validation_path(
    object_name: str,
    *,
    selection_object_names: list[str] | None = None,
) -> bool:
    """Paths eligible for pre-upload CSV content validation (Flowed-first when batch given)."""
    return (
        classify_bt_plot_path(
            object_name,
            selection_object_names=selection_object_names,
        )
        == "csv"
    )


def is_plottable_csv_object_path(
    object_name: str,
    *,
    selection_object_names: list[str] | None = None,
) -> bool:
    """CSV paths eligible for validate-job-trans / data-visual."""
    return (
        classify_bt_plot_path(
            object_name,
            selection_object_names=selection_object_names,
        )
        == "csv"
    )


def normalize_plottable_object_path(object_name: str) -> str:
    return normalize_object_path(object_name).lstrip("/")
