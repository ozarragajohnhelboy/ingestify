"""Primary vs supplemental deliverable file roles (ext-based, scalable)."""

from __future__ import annotations

from pathlib import Path

# Count/data extractors operate on these.
PRIMARY_EXTENSIONS: frozenset[str] = frozenset(
    {".xlsx", ".xls", ".xlsm", ".csv", ".tsv", ".txt", ".prn"}
)

# Linked attachments — stored in dim_deliv_assets, not fact-extracted.
SUPPLEMENTAL_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".pdf",
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
        ".bmp",
        ".tif",
        ".tiff",
        ".kmz",
        ".kml",
        ".docx",
        ".doc",
        ".svg",
    }
)

# Containers may hold either; try as primary first.
CONTAINER_EXTENSIONS: frozenset[str] = frozenset({".zip"})

_CONTENT_TYPES: dict[str, str] = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".kmz": "application/vnd.google-earth.kmz",
    ".kml": "application/vnd.google-earth.kml+xml",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc": "application/msword",
    ".svg": "image/svg+xml",
}


def file_ext(filename: str) -> str:
    return Path(filename or "").suffix.lower()


def content_type_for(filename: str) -> str | None:
    return _CONTENT_TYPES.get(file_ext(filename))


def is_supplemental_file(filename: str) -> bool:
    return file_ext(filename) in SUPPLEMENTAL_EXTENSIONS


def is_primary_file(filename: str) -> bool:
    ext = file_ext(filename)
    return ext in PRIMARY_EXTENSIONS or ext in CONTAINER_EXTENSIONS


def classify_file_role(filename: str) -> str:
    """Return primary | supplemental | unsupported."""
    if is_supplemental_file(filename):
        return "supplemental"
    if is_primary_file(filename):
        return "primary"
    return "unsupported"
