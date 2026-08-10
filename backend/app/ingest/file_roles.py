"""Primary vs supplemental deliverable file roles (ext-based, scalable)."""

from __future__ import annotations

from pathlib import Path

# Tabular count files — parsed when a matching extractor exists.
PRIMARY_EXTENSIONS: frozenset[str] = frozenset(
    {".xlsx", ".xls", ".xlsm", ".csv", ".tsv", ".txt", ".prn"}
)

# Project deliverable assets stored in tbl_deliv_assets (no count extraction).
ASSET_EXTENSIONS: frozenset[str] = frozenset(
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
        ".ppt",
        ".pptx",
    }
)

ALLOWED_DELIVERABLE_EXTENSIONS: frozenset[str] = PRIMARY_EXTENSIONS | ASSET_EXTENSIONS

# Backward-compatible alias
SUPPLEMENTAL_EXTENSIONS = ASSET_EXTENSIONS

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
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".prn": "text/plain",
}


def file_ext(filename: str) -> str:
    return Path(filename or "").suffix.lower()


def content_type_for(filename: str) -> str | None:
    return _CONTENT_TYPES.get(file_ext(filename))


def is_allowed_deliverable_extension(filename: str) -> bool:
    return file_ext(filename) in ALLOWED_DELIVERABLE_EXTENSIONS


def deliverable_extension_error(filename: str) -> str | None:
    """Return a user-facing error when the extension is not on the deliverable allowlist."""
    name = (filename or "").strip()
    if not name:
        return "Each upload must include a filename."
    if is_allowed_deliverable_extension(name):
        return None
    ext = file_ext(name) or "(no extension)"
    return (
        f"{Path(name).name}: file type {ext} is not allowed. "
        "Use csv, png, jpeg, jpg, txt, prn, xls, xlsx, xlsm, kmz, kml, doc, docx, pdf, or similar."
    )


def is_asset_file(filename: str) -> bool:
    return file_ext(filename) in ASSET_EXTENSIONS


def is_supplemental_file(filename: str) -> bool:
    return is_asset_file(filename)


def is_primary_file(filename: str) -> bool:
    ext = file_ext(filename)
    return ext in PRIMARY_EXTENSIONS


def classify_file_role(filename: str) -> str:
    """Return primary | asset for allowed deliverable extensions."""
    if is_asset_file(filename):
        return "asset"
    if is_primary_file(filename):
        return "primary"
    return "asset"
