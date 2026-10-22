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


def _batch_looks_like_csv_folder_pick(selection_paths: list[str]) -> bool:
    if not selection_paths:
        return False
    for raw in selection_paths:
        norm = normalize_object_path(raw)
        if not norm:
            continue
        parts = [part for part in norm.split("/") if part]
        if len(parts) <= 1:
            if manual_count_folder_from_filename(parts[0] if parts else "") is None:
                return False
            continue
        if parts[0].lower() != "csv":
            return False
    return True


def _batch_is_csv_directory_upload(selection_paths: list[str]) -> bool:
    """True when every manual-count CSV in the batch is a CSV/… or File(s)-pick basename."""
    if not _batch_looks_like_csv_folder_pick(selection_paths):
        return False
    count_csvs: list[str] = []
    for raw in selection_paths:
        norm = normalize_object_path(raw)
        if not norm.lower().endswith(".csv"):
            continue
        if manual_count_folder_from_filename(Path(norm).name) is None:
            continue
        count_csvs.append(norm)
    if not count_csvs:
        return False
    return all(
        is_bt_standalone_csv_directory_path(norm)
        or is_bt_bare_file_pick_manual_count_csv_path(norm)
        for norm in count_csvs
    )


def is_bt_standalone_csv_directory_path(path: str) -> bool:
    """
    CSV/… layout without a Flowed/ segment (Flowed or CSV folder pick storage).
    Not used when the batch also contains canonical Flowed/CSV paths.
    """
    norm = normalize_object_path(path)
    if not norm.lower().endswith(".csv"):
        return False
    folders = [part for part in norm.split("/")[:-1] if part]
    if not folders or folders[0].lower() != "csv":
        return False
    return not any(part.lower() == "flowed" for part in folders)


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
    if is_bt_strict_count_csv_folder_path(path):
        return True
    if _selection_has_canonical_flowed_csv_directory(selection_paths):
        return False
    if not _batch_is_csv_directory_upload(selection_paths):
        return False
    return is_bt_standalone_csv_directory_path(path)


def is_bt_strict_count_csv_folder_path(path: str) -> bool:
    """
    Manual-count CSV under any Flowed/CSV directory in the upload tree.

    A leading project or site folder (26-120066, NorthGate, Data Archive BT, …)
    may appear before Flowed/CSV. Export/Flowed/CSV, Processed/Flowed/CSV, and
    CSV files outside a Flowed/CSV pair are not database scope.
    """
    norm = normalize_object_path(path)
    if not norm.lower().endswith(".csv"):
        return False
    return is_bt_canonical_flowed_directory_csv_path(path)


def is_bt_bare_file_pick_manual_count_csv_path(path: str) -> bool:
    """File(s) pick: object path is only a data-count basename (no CSV/ folder segment)."""
    norm = normalize_object_path(path)
    parts = [part for part in norm.split("/") if part]
    if len(parts) != 1:
        return False
    return manual_count_folder_from_filename(parts[0]) is not None


def _is_direct_child_count_csv(path: str) -> bool:
    """Count CSV stored as Folder/file.csv: it sits directly in the uploaded folder."""
    norm = normalize_object_path(path)
    parts = [part for part in norm.split("/") if part]
    if len(parts) != 2:
        return False
    return manual_count_folder_from_filename(parts[-1]) is not None


def _selection_has_flowed_folder(object_names: list[str]) -> bool:
    for raw in object_names:
        norm = normalize_object_path(raw)
        parts = [part for part in norm.split("/") if part]
        if any(part.lower() == "flowed" for part in parts):
            return True
    return False


def _path_has_non_plot_segment(path: str) -> bool:
    return any(
        part.strip().lower() in _NON_CANONICAL_FLOWED_PARENTS
        for part in normalize_object_path(path).split("/")
        if part
    )


def _batch_is_manual_count_csv_only(object_names: list[str]) -> bool:
    if not object_names:
        return False
    for raw in object_names:
        norm = normalize_object_path(raw)
        name = Path(norm).name
        if not norm.lower().endswith(".csv"):
            return False
        if manual_count_folder_from_filename(name) is None:
            return False
    return True


def _batch_has_canonical_flowed_csv(object_names: list[str]) -> bool:
    return any(is_bt_canonical_flowed_directory_csv_path(p) for p in object_names if p)


def _batch_requires_flowed_csv_layout(object_names: list[str]) -> bool:
    return not _batch_is_manual_count_csv_only(object_names)


def _is_flowed_non_csv_sibling_count_path(path: str) -> bool:
    norm = normalize_object_path(path)
    parts = [part for part in norm.split("/") if part]
    flowed_index = next(
        (i for i, part in enumerate(parts) if part.lower() == "flowed"),
        -1,
    )
    if flowed_index < 0:
        return False
    next_seg = parts[flowed_index + 1] if flowed_index + 1 < len(parts) else ""
    return next_seg.lower() != "csv"


def is_bt_data_count_csv_path(
    path: str,
    *,
    selection_object_names: list[str] | None = None,
) -> bool:
    """Data-count CSV (YY-NNNNNN Type-loc.csv) — plot bucket (mirrors frontend classifyBtUploadFileBucket)."""
    name = Path(normalize_object_path(path)).name
    if manual_count_folder_from_filename(name) is None:
        return False
    norm = normalize_object_path(path)
    norms = (
        [normalize_object_path(p) for p in selection_object_names if p]
        if selection_object_names
        else []
    )
    if norm.lower().startswith("manual-counts/"):
        return False
    if norms and all(is_bt_bare_file_pick_manual_count_csv_path(n) for n in norms):
        return is_bt_bare_file_pick_manual_count_csv_path(norm)
    if norms and _batch_requires_flowed_csv_layout(norms) and not _batch_has_canonical_flowed_csv(norms):
        return False
    if norms and _batch_requires_flowed_csv_layout(norms):
        return is_bt_canonical_flowed_directory_csv_path(norm)
    if not norms:
        if is_bt_canonical_flowed_directory_csv_path(norm):
            return True
        if is_bt_bare_file_pick_manual_count_csv_path(norm):
            return True
        return False
    if _selection_has_flowed_folder(norms):
        return is_bt_canonical_flowed_directory_csv_path(norm)
    if _path_has_non_plot_segment(norm) or _is_flowed_non_csv_sibling_count_path(norm):
        return False
    return True


def is_bt_flowed_csv_path(path: str) -> bool:
    """CSV under a Flowed/CSV directory (any depth, excluding Export/Processed parents)."""
    return is_bt_strict_count_csv_folder_path(path)


def is_bt_any_csv_path(path: str) -> bool:
    norm = normalize_object_path(path)
    return norm.lower().endswith(".csv")


def resolve_bt_manual_count_csv_scope(object_names: list[str]) -> str:
    """
    Scope for a batch of uploaded paths.
    - flowed: at least one plot-bucket manual-count CSV
    - files: File(s) pick with bare data-count basenames (no count folder in path)
    - none: no plottable manual-count CSV scope
    """
    norms = [normalize_object_path(p) for p in object_names if p]
    if not norms:
        return "none"
    if all(is_bt_bare_file_pick_manual_count_csv_path(n) for n in norms):
        return "files"
    if any(is_bt_data_count_csv_path(n, selection_object_names=norms) for n in norms):
        return "flowed"
    return "none"


def is_bt_scoped_csv_path(path: str, scope: str, *, selection_paths: list[str] | None = None) -> bool:
    norms = [normalize_object_path(p) for p in (selection_paths or [path]) if p]
    if scope == "files":
        return is_bt_bare_file_pick_manual_count_csv_path(path)
    if scope == "flowed":
        return is_bt_data_count_csv_path(path, selection_object_names=norms)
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

    CSV rows are plotted only from every Flowed/CSV directory in the upload tree
    when the basename is a data-count file (26-120066 Cars-002.csv).
    ``selection_object_names`` applies CSV-folder and Flowed/CSV batch rules when set.
    """
    path = normalize_object_path(object_name)
    if is_bt_locations_list_path(path) or is_legacy_locations_list_path(path):
        return "excel"
    if is_bt_kmz_path(path):
        return "kmz"
    if is_bt_data_count_csv_path(
        path,
        selection_object_names=selection_object_names,
    ):
        return "csv"
    return None


def is_valid_bt_csv_validation_path(
    object_name: str,
    *,
    selection_object_names: list[str] | None = None,
) -> bool:
    """Paths eligible for pre-upload CSV content validation.

    Flowed/CSV data-count files are always in scope. A count CSV that sits
    directly in the uploaded folder is in scope only when the selection has no
    Flowed/CSV folder. Nested class and day folders stay out.
    Plot scope is unchanged.
    """
    if (
        classify_bt_plot_path(
            object_name,
            selection_object_names=selection_object_names,
        )
        == "csv"
    ):
        return True
    norms = (
        [normalize_object_path(p) for p in selection_object_names if p]
        if selection_object_names
        else []
    )
    if norms and _batch_has_canonical_flowed_csv(norms):
        return False
    return is_bt_bare_file_pick_manual_count_csv_path(object_name) or _is_direct_child_count_csv(
        object_name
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
