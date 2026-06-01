"""Scan repo manual-counts/ for real BT Upload stress payloads (matches UI path rules)."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

PROJECT_CODE_RE = re.compile(r"\d{2}-\d{6}")
LOCATION_SUFFIX_RE = re.compile(r"-(\d{3})$")

MANUAL_COUNT_FOLDER_NAMES = (
    "Bikes",
    "Peds",
    "Cars",
    "Trucks",
    "Buses",
    "Duals",
    "TTST",
    *(f"Class {i}" for i in range(1, 14)),
)

CLASSIFY_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("Manual-counts/TTST", re.compile(r"\bttst\b", re.I)),
    ("Manual-counts/Duals", re.compile(r"\bduals?\b", re.I)),
    ("Manual-counts/Trucks", re.compile(r"\b(?:trucks?|ht)\b", re.I)),
    ("Manual-counts/Buses", re.compile(r"\bbus(?:es)?\b", re.I)),
    ("Manual-counts/Peds", re.compile(r"\b(?:peds?|pedestrian)\b", re.I)),
    ("Manual-counts/Bikes", re.compile(r"\bbikes?\b", re.I)),
    ("Manual-counts/Cars", re.compile(r"\bcars?\b", re.I)),
    ("Manual-counts/Golf-cart", re.compile(r"\bgolf[\s-]?cart\b", re.I)),
)


@dataclass(frozen=True)
class RealUploadFile:
    local_path: Path
    object_name: str
    destination_prefix: str
    content_type: str
    project_code: str
    location_index: str

    def read_bytes(self) -> bytes:
        return self.local_path.read_bytes()


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def default_data_dir() -> Path:
    override = os.environ.get("STRESS_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    return _repo_root() / "manual-counts"


def _searchable_name(file_name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", file_name.lower())


def _is_locations_list_excel(file_name: str) -> bool:
    ext = Path(file_name).suffix.lower()
    if ext not in {".xlsx", ".xls", ".xlsm"}:
        return False
    return bool(re.search(r"\blocations?\s*list\b", _searchable_name(file_name)))


def classify_manual_count_path(file_name: str) -> str | None:
    """Return GCS object_name prefix path (Manual-counts/...) or None if not plottable."""
    searchable = _searchable_name(file_name)
    ext = Path(file_name).suffix.lower()

    if _is_locations_list_excel(file_name):
        return f"Manual-counts/{file_name}"

    if ext != ".csv":
        return None

    class_match = re.search(r"\bclass\s+(\d{1,2})\b", searchable)
    if class_match:
        n = int(class_match.group(1))
        if 1 <= n <= 13:
            return f"Manual-counts/Class {n}/{file_name}"

    for folder, pattern in CLASSIFY_RULES:
        if pattern.search(searchable):
            return f"{folder}/{file_name}"

    return None


def parse_project_code(file_name: str) -> str | None:
    match = PROJECT_CODE_RE.search(file_name)
    return match.group(0) if match else None


def parse_location_index(file_name: str) -> str | None:
    stem = Path(file_name).stem
    full = re.search(r"\b(\d{2}-\d{6})-(\d{3})\b", stem)
    if full:
        return full.group(2)
    trailing = LOCATION_SUFFIX_RE.search(stem)
    return trailing.group(1) if trailing else None


def discover_real_upload_files(
    data_dir: Path | None = None,
    *,
    root_prefix: str = "moved-from-storage",
    project_filter: str | None = None,
    csv_only: bool = True,
) -> list[RealUploadFile]:
    """
    Discover plottable files under manual-counts/ (CSV under CSV/, Locations List xlsx).

    Mirrors frontend classifyFileItem + buildDestinationPrefix.
    """
    base = (data_dir or default_data_dir()).resolve()
    if not base.is_dir():
        return []

    root_prefix = root_prefix.strip().strip("/")
    project_filter = (project_filter or os.environ.get("STRESS_PROJECT_ID", "")).strip()
    fixtures: list[RealUploadFile] = []

    candidates: list[Path] = []
    csv_root = base / "CSV"
    if csv_root.is_dir():
        candidates.extend(p for p in csv_root.rglob("*") if p.is_file())
    for path in base.iterdir():
        if path.is_file() and path.suffix.lower() in {".xlsx", ".xls", ".xlsm"}:
            candidates.append(path)

    seen: set[str] = set()
    for path in sorted(candidates):
        file_name = path.name
        object_name = classify_manual_count_path(file_name)
        if not object_name:
            continue
        if csv_only and not object_name.lower().endswith(".csv"):
            continue

        project_code = parse_project_code(file_name)
        location_index = parse_location_index(file_name)
        if not project_code or not location_index:
            continue
        if project_filter and project_code != project_filter:
            continue

        key = f"{project_code}/{location_index}/{object_name}"
        if key in seen:
            continue
        seen.add(key)

        ext = path.suffix.lower()
        content_type = (
            "text/csv"
            if ext == ".csv"
            else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
        destination_prefix = f"{root_prefix}/{project_code}/{location_index}"
        fixtures.append(
            RealUploadFile(
                local_path=path,
                object_name=object_name,
                destination_prefix=destination_prefix,
                content_type=content_type,
                project_code=project_code,
                location_index=location_index,
            )
        )

    return fixtures


_cached: list[RealUploadFile] | None = None


def get_real_upload_files(*, reload: bool = False) -> list[RealUploadFile]:
    global _cached
    use_real = os.environ.get("STRESS_USE_REAL_DATA", "").strip().lower() in ("1", "true", "yes")
    if not use_real:
        return []
    if _cached is None or reload:
        _cached = discover_real_upload_files()
    return _cached


def real_data_summary() -> str | None:
    files = get_real_upload_files()
    if not files:
        return None
    projects = sorted({f.project_code for f in files})
    locations = sorted({f.location_index for f in files})
    return (
        f"real data: {len(files)} files from {default_data_dir()}  "
        f"projects={','.join(projects)}  locations={locations[0]}..{locations[-1]} ({len(locations)} ids)"
    )
