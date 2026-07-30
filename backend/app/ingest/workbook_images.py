"""Extract images embedded in Excel worksheet deliverables."""

from __future__ import annotations

import io
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_OOXML_EXTENSIONS = {".xlsx", ".xlsm", ".xltx", ".xltm"}
_LEGACY_XLS = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_ZIP_SIGNATURE = b"PK\x03\x04"
_SHEET_SAFE_RE = re.compile(r"[^A-Za-z0-9._-]+")
_IMAGE_SIGNATURES: tuple[tuple[bytes, bytes, str, str], ...] = (
    (b"\x89PNG\r\n\x1a\n", b"IEND\xaeB`\x82", "image/png", ".png"),
    (b"\xff\xd8\xff", b"\xff\xd9", "image/jpeg", ".jpg"),
    (b"GIF87a", b"\x00\x3b", "image/gif", ".gif"),
    (b"GIF89a", b"\x00\x3b", "image/gif", ".gif"),
)


@dataclass(frozen=True, slots=True)
class EmbeddedWorkbookImage:
    sheet_name: str
    index: int
    filename: str
    payload: bytes
    content_type: str
    extension: str


def _safe_sheet_token(sheet_name: str) -> str:
    token = _SHEET_SAFE_RE.sub("_", str(sheet_name or "Sheet").strip())
    return token.strip("._-") or "Sheet"


def _asset_filename(source_filename: str, sheet_name: str, index: int, extension: str) -> str:
    stem = Path(source_filename or "workbook").stem
    ext = extension if extension.startswith(".") else f".{extension}"
    return f"{stem}__{_safe_sheet_token(sheet_name)}__embedded_{index}{ext}"


def _content_type_for_extension(extension: str) -> str:
    ext = str(extension or "").lower()
    if not ext.startswith("."):
        ext = f".{ext}"
    mapping = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".bmp": "image/bmp",
        ".tif": "image/tiff",
        ".tiff": "image/tiff",
        ".webp": "image/webp",
        ".emf": "image/emf",
        ".wmf": "image/wmf",
    }
    return mapping.get(ext, "application/octet-stream")


def _normalize_worksheet_filter(worksheet_names: list[str] | None) -> set[str] | None:
    if not worksheet_names:
        return None
    names = {str(name).strip() for name in worksheet_names if str(name or "").strip()}
    return names or None


def _image_from_openpyxl(
    image: Any,
    *,
    source_filename: str,
    sheet_name: str,
    index: int,
) -> EmbeddedWorkbookImage | None:
    payload: bytes | None = None
    data_fn = getattr(image, "_data", None)
    if callable(data_fn):
        try:
            raw = data_fn()
            if isinstance(raw, (bytes, bytearray)):
                payload = bytes(raw)
        except Exception:
            payload = None
    if not payload:
        return None

    fmt = str(getattr(image, "format", "") or "").lower().strip(".")
    path_hint = str(getattr(image, "path", "") or "")
    extension = Path(path_hint).suffix.lower() if path_hint else ""
    if not extension:
        extension = f".{fmt}" if fmt else ".png"
    if extension == ".jpeg":
        extension = ".jpg"

    return EmbeddedWorkbookImage(
        sheet_name=sheet_name,
        index=index,
        filename=_asset_filename(source_filename, sheet_name, index, extension),
        payload=payload,
        content_type=_content_type_for_extension(extension),
        extension=extension,
    )


def _extract_openpyxl_images(
    payload: bytes,
    *,
    source_filename: str,
    worksheet_filter: set[str] | None,
) -> list[EmbeddedWorkbookImage]:
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(payload), data_only=True)
    images: list[EmbeddedWorkbookImage] = []
    for worksheet in workbook.worksheets:
        sheet_name = str(worksheet.title or "Sheet")
        if worksheet_filter is not None and sheet_name not in worksheet_filter:
            continue
        sheet_images = list(getattr(worksheet, "_images", []) or [])
        if not sheet_images:
            continue
        for index, image in enumerate(sheet_images, start=1):
            parsed = _image_from_openpyxl(
                image,
                source_filename=source_filename,
                sheet_name=sheet_name,
                index=index,
            )
            if parsed is not None:
                images.append(parsed)
    return images


def _legacy_xls_sheet_names(payload: bytes) -> list[str]:
    try:
        import xlrd

        book = xlrd.open_workbook(file_contents=payload, on_demand=True)
        return [str(name) for name in book.sheet_names()]
    except Exception:
        return []


def _scan_binary_images(payload: bytes) -> list[tuple[bytes, str, str]]:
    found: list[tuple[bytes, str, str]] = []
    seen_ranges: list[tuple[int, int]] = []

    def _overlap(start: int, end: int) -> bool:
        return any(not (end <= s or start >= e) for s, e in seen_ranges)

    for start_sig, end_sig, content_type, extension in _IMAGE_SIGNATURES:
        start = 0
        while start < len(payload):
            idx = payload.find(start_sig, start)
            if idx < 0:
                break
            end_idx = payload.find(end_sig, idx + len(start_sig))
            if end_idx < 0:
                start = idx + 1
                continue
            end = end_idx + len(end_sig)
            if end <= idx or _overlap(idx, end):
                start = idx + 1
                continue
            seen_ranges.append((idx, end))
            found.append((payload[idx:end], content_type, extension))
            start = end
    return found


def _extract_legacy_xls_images(
    payload: bytes,
    *,
    source_filename: str,
    worksheet_filter: set[str] | None,
) -> list[EmbeddedWorkbookImage]:
    sheet_names = _legacy_xls_sheet_names(payload)
    if worksheet_filter is not None:
        sheet_names = [name for name in sheet_names if name in worksheet_filter]
    blobs = _scan_binary_images(payload)
    if not blobs:
        return []

    images: list[EmbeddedWorkbookImage] = []
    if sheet_names and len(blobs) == len(sheet_names):
        for sheet_name, (blob, content_type, extension) in zip(sheet_names, blobs, strict=False):
            images.append(
                EmbeddedWorkbookImage(
                    sheet_name=sheet_name,
                    index=1,
                    filename=_asset_filename(source_filename, sheet_name, 1, extension),
                    payload=blob,
                    content_type=content_type,
                    extension=extension,
                )
            )
        return images

    target_sheet = sheet_names[0] if sheet_names else "Workbook"
    for index, (blob, content_type, extension) in enumerate(blobs, start=1):
        images.append(
            EmbeddedWorkbookImage(
                sheet_name=target_sheet,
                index=index,
                filename=_asset_filename(source_filename, target_sheet, index, extension),
                payload=blob,
                content_type=content_type,
                extension=extension,
            )
        )
    return images


def is_workbook_image_candidate(filename: str, payload: bytes) -> bool:
    ext = Path(filename or "").suffix.lower()
    if ext in _OOXML_EXTENSIONS:
        return True
    if ext == ".xls" and payload[:8] == _LEGACY_XLS:
        return True
    if payload[:4] == _ZIP_SIGNATURE:
        return ext in {".xls", ".xlsx", ".xlsm", ""}
    return False


def extract_workbook_embedded_images(
    filename: str,
    payload: bytes,
    *,
    worksheet_names: list[str] | None = None,
) -> list[EmbeddedWorkbookImage]:
    """Return worksheet-embedded images from an Excel workbook payload."""
    if not payload or not is_workbook_image_candidate(filename, payload):
        return []

    worksheet_filter = _normalize_worksheet_filter(worksheet_names)
    ext = Path(filename or "").suffix.lower()
    is_zip = payload[:4] == _ZIP_SIGNATURE
    is_legacy_xls = payload[:8] == _LEGACY_XLS and not is_zip

    if is_zip or ext in _OOXML_EXTENSIONS:
        try:
            images = _extract_openpyxl_images(
                payload,
                source_filename=filename,
                worksheet_filter=worksheet_filter,
            )
            if images:
                return images
        except Exception:
            pass

    if is_legacy_xls or (ext == ".xls" and not is_zip):
        return _extract_legacy_xls_images(
            payload,
            source_filename=filename,
            worksheet_filter=worksheet_filter,
        )

    return []


def embedded_image_hash(image: EmbeddedWorkbookImage) -> str:
    """Stable per-worksheet hash so identical bytes on different sheets stay distinct."""
    import hashlib

    key = f"{image.sheet_name}\0{image.index}\0".encode("utf-8") + image.payload
    return hashlib.sha256(key).hexdigest().lower()
