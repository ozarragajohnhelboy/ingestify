"""BT upload path helpers (mirrors frontend uploadClassification.js BT flow)."""

from __future__ import annotations

import re
from pathlib import Path

from app.text_chars import to_searchable_token

_EXCEL_EXTS = {".xlsx", ".xls", ".xlsm"}
_LOCATIONS_LIST_RE = re.compile(r"\blocations?\s*list\b", re.IGNORECASE)
_FLOWED_CSV_FOLDER_RE = re.compile(r"(^|/)flowed/csv/", re.IGNORECASE)
_PROJECT_CODE_RE = re.compile(r"\d{2}-\d{6}")
# Leading project folder (26-120066, 26-120066 - Issues) may wrap the count directory.
_PROJECT_WRAPPER_RE = re.compile(r"^\d{2}-\d{6}\b", re.IGNORECASE)
# "CSV", "Day 1 CSV", "Day 2 CSV" — not a substring inside an unrelated word.
_CSV_IN_FOLDER_RE = re.compile(r"\bcsv\b", re.IGNORECASE)
_DAY_FOLDER_RE = re.compile(r"\bday\s*\d+\b|^day\d+\b", re.IGNORECASE)
# Parents allowed directly above a folder named exactly CSV.
_ALLOWED_CSV_PARENTS = (
    (),
    ("flowed",),
    ("data archive bt", "flowed"),
)
# Flowed/CSV is not canonical when Flowed sits under these folders (e.g. Export/Flowed/CSV).
_NON_CANONICAL_FLOWED_PARENTS = frozenset(
    {
        "export",
        "exports",
        "processed",
        "processed original",
    }
)


def normalize_object_path(object_name: str) -> str:
    return (object_name or "").replace("\\", "/").strip()


def is_locations_list_excel(file_name: str, ext: str) -> bool:
    if ext not in _EXCEL_EXTS:
        return False
    searchable = to_searchable_token(file_name)
    return bool(_LOCATIONS_LIST_RE.search(searchable))


def manual_count_folder_from_filename(file_name: str) -> str | None:
    """Infer Cars/Bikes/… from a manual-count CSV basename (File(s) upload)."""
    if not file_name.lower().endswith(".csv"):
        return None
    if not _PROJECT_CODE_RE.search(file_name):
        return None
    from app.bt.bt_parse import manual_count_folder_from_object_name

    return manual_count_folder_from_object_name(file_name)


def _is_day_count_folder(segment: str) -> bool:
    return bool(_DAY_FOLDER_RE.search(segment or ""))


def is_bt_canonical_flowed_directory_csv_path(path: str) -> bool:
    """Path includes Flowed/CSV with CSV as the direct child of Flowed."""
    norm = normalize_object_path(path)
    folders = [part for part in norm.split("/")[:-1] if part]
    for index in range(len(folders) - 1):
        if folders[index].lower() != "flowed" or folders[index + 1].lower() != "csv":
            continue
        parent = folders[index - 1].strip().lower() if index > 0 else ""
        if parent in _NON_CANONICAL_FLOWED_PARENTS:
            continue
        return True
    return False


def _is_day_named_count_folder_path(path: str) -> bool:
    norm = normalize_object_path(path)
    folders = [part for part in norm.split("/")[:-1] if part]
    return any(
        _CSV_IN_FOLDER_RE.search(part) and part.lower() != "csv"
        for part in folders
    )


def _selection_has_canonical_flowed_csv_directory(object_names: list[str]) -> bool:
    return any(is_bt_canonical_flowed_directory_csv_path(p) for p in object_names if p)


def _is_csv_directory_under_day_folder(path: str) -> bool:
    norm = normalize_object_path(path)
    folders = [part for part in norm.split("/")[:-1] if part]
    for index, segment in enumerate(folders):
        if segment.lower() != "csv":
            continue
        before = folders[:index]
        if len(before) == 1 and _is_day_count_folder(before[0]):
            return True
    return False


def is_bt_strict_count_csv_folder_path_for_selection(
    path: str, selection_paths: list[str]
) -> bool:
    if not is_bt_strict_count_csv_folder_path(path):
        return False
    if not _selection_has_canonical_flowed_csv_directory(selection_paths):
        return True
    if _is_day_named_count_folder_path(path):
        return True
    if _is_csv_directory_under_day_folder(path):
        return True
    return is_bt_canonical_flowed_directory_csv_path(path)


def is_bt_strict_count_csv_folder_path(path: str) -> bool:
    """
    Count-data CSV directory.

    Allowed:
      CSV/
      Flowed/CSV/
      Data Archive BT/Flowed/CSV/
      Day 1 CSV/          (CSV is part of the folder name)
      Day 3/CSV/          (a day folder directly above CSV/)
    A leading project folder (26-120066, 26-120066 - Issues) may wrap those.
    Processed/CSV/, Export/, and Flowed/Bikes/ are not count folders.
    """
    norm = normalize_object_path(path)
    if not norm.lower().endswith(".csv"):
        return False
    folders = [part for part in norm.split("/")[:-1] if part]
    # "Day 1 CSV" / "Day 2 CSV" — the folder name itself contains CSV.
    if any(
        _CSV_IN_FOLDER_RE.search(part) and part.lower() != "csv"
        for part in folders
    ):
        return True
    for index, segment in enumerate(folders):
        if segment.lower() != "csv":
            continue
        before = folders[:index]
        while before and _PROJECT_WRAPPER_RE.match(before[0].strip()):
            before = before[1:]
        key = tuple(part.lower() for part in before)
        if key in _ALLOWED_CSV_PARENTS:
            return True
        lower = [part.strip().lower() for part in before]
        if (
            len(lower) >= 2
            and lower[-1] == "flowed"
            and lower[-2] == "data archive bt"
        ):
            return True
        if len(lower) >= 1 and lower[-1] == "flowed":
            parent_of_flowed = lower[-2] if len(lower) >= 2 else ""
            if parent_of_flowed in _NON_CANONICAL_FLOWED_PARENTS:
                return False
            return True
        if not lower:
            return True
        if len(before) == 1 and _is_day_count_folder(before[0]):
            return True
    return False


def is_bt_bare_file_pick_manual_count_csv_path(path: str) -> bool:
    """File(s) pick: object path is only a data-count basename (no CSV/ folder segment)."""
    norm = normalize_object_path(path)
    parts = [part for part in norm.split("/") if part]
    if len(parts) != 1:
        return False
    return manual_count_folder_from_filename(parts[0]) is not None


def is_bt_data_count_csv_path(path: str) -> bool:
    """Data-count CSV (YY-NNNNNN Type-loc.csv) in a strict count folder or File(s) pick."""
    name = Path(normalize_object_path(path)).name
    if manual_count_folder_from_filename(name) is None:
        return False
    if is_bt_strict_count_csv_folder_path(path):
        return True
    return is_bt_bare_file_pick_manual_count_csv_path(path)


def is_bt_flowed_csv_path(path: str) -> bool:
    """CSV under CSV/, Flowed/CSV/, Data Archive BT/Flowed/CSV/, or a Day N CSV folder."""
    return is_bt_strict_count_csv_folder_path(path)


def is_bt_any_csv_path(path: str) -> bool:
    norm = normalize_object_path(path)
    return norm.lower().endswith(".csv")


def resolve_bt_manual_count_csv_scope(object_names: list[str]) -> str:
    """
    Scope for a batch of uploaded paths.
    - flowed: at least one CSV under a folder whose name contains CSV
    - files: File(s) pick with bare data-count basenames (no count folder in path)
    - none: no plottable manual-count CSV scope
    """
    norms = [normalize_object_path(p) for p in object_names if p]
    if any(is_bt_strict_count_csv_folder_path_for_selection(n, norms) for n in norms):
        return "flowed"
    if any(is_bt_bare_file_pick_manual_count_csv_path(n) for n in norms):
        return "files"
    return "none"


def is_bt_scoped_csv_path(path: str, scope: str, *, selection_paths: list[str] | None = None) -> bool:
    if scope == "flowed":
        norms = selection_paths or [path]
        return is_bt_strict_count_csv_folder_path_for_selection(path, norms) and (
            manual_count_folder_from_filename(Path(normalize_object_path(path)).name) is not None
        )
    if scope == "files":
        return is_bt_bare_file_pick_manual_count_csv_path(path)
    return False


def filter_bt_scoped_csv_paths(object_names: list[str]) -> list[str]:
    norms = [normalize_object_path(p) for p in object_names if p]
    scope = resolve_bt_manual_count_csv_scope(norms)
    out: list[str] = []
    for norm in norms:
        if is_bt_scoped_csv_path(norm, scope, selection_paths=norms):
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


_KMZ_EXTS = {".kmz", ".kml"}


def is_bt_kmz_path(path: str) -> bool:
    """KMZ/KML map files used as All Flow pin source (TMC loc_index + coords)."""
    norm = normalize_object_path(path)
    return Path(norm).suffix.lower() in _KMZ_EXTS


def classify_bt_plot_path(
    object_name: str,
    *,
    selection_object_names: list[str] | None = None,
) -> str | None:
    """Return 'excel' / 'kmz' / 'csv' for plottable BT paths, or None.

    CSV rows are plotted only from CSV/, Flowed/CSV/, Data Archive BT/Flowed/CSV/,
    or a day folder such as Day 1 CSV/, and only when the basename is a
    data-count file (26-120066 Cars-002.csv). Processed/CSV/ is not plotted.
    ``selection_object_names`` is kept for callers and does not widen that set.
    """
    _ = selection_object_names
    path = normalize_object_path(object_name)
    if is_bt_locations_list_path(path) or is_legacy_locations_list_path(path):
        return "excel"
    if is_bt_kmz_path(path):
        return "kmz"
    if is_bt_data_count_csv_path(path):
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
