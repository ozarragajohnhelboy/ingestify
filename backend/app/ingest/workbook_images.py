"""Extract images embedded in Excel worksheet deliverables."""

from __future__ import annotations

import io
import posixpath
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from defusedxml.ElementTree import ParseError, fromstring as _xml_fromstring

from app.text_chars import safe_filename_token

_OOXML_EXTENSIONS = {".xlsx", ".xlsm", ".xltx", ".xltm"}
_LEGACY_XLS = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_ZIP_SIGNATURE = b"PK\x03\x04"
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
    return safe_filename_token(sheet_name, fallback="Sheet")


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


def _worksheet_name_key(name: str) -> str:
    return str(name or "").strip().casefold()


DEFAULT_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST: tuple[str, ...] = ("Peak Summary",)


def asset_image_skip_worksheet_terms(names: list[str] | tuple[str, ...] | None) -> tuple[str, ...]:
    source = names if names is not None else DEFAULT_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST
    return tuple(_worksheet_name_key(name) for name in source if str(name or "").strip())


# Back-compat alias (default blacklist terms).
ASSET_IMAGE_SKIP_WORKSHEETS = asset_image_skip_worksheet_terms(None)


def _is_asset_image_skip_worksheet(sheet_name: str, *, skip_terms: tuple[str, ...]) -> bool:
    sheet_key = _worksheet_name_key(sheet_name)
    if not sheet_key or not skip_terms:
        return False
    return any(term in sheet_key for term in skip_terms if term)


def _asset_eligible_workbook_images(
    images: list[EmbeddedWorkbookImage],
    *,
    skip_terms: tuple[str, ...],
) -> list[EmbeddedWorkbookImage]:
    return [
        image for image in images if not _is_asset_image_skip_worksheet(image.sheet_name, skip_terms=skip_terms)
    ]


def _normalize_worksheet_filter(worksheet_names: list[str] | None) -> set[str] | None:
    if not worksheet_names:
        return None
    names = {str(name).strip() for name in worksheet_names if str(name or "").strip()}
    return names or None


def _zip_member_path(path_hint: str) -> str:
    normalized = str(path_hint or "").replace("\\", "/").lstrip("/")
    if normalized.startswith("xl/"):
        return normalized
    if normalized.startswith("media/"):
        return f"xl/{normalized}"
    return normalized


def _read_zip_member(payload: bytes, member_path: str) -> bytes | None:
    target = _zip_member_path(member_path)
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            names = set(archive.namelist())
            if target in names:
                return archive.read(target)
            alt = target.lstrip("/")
            if alt in names:
                return archive.read(alt)
    except Exception:
        return None
    return None


def _local_xml_tag(tag: str) -> str:
    return str(tag or "").rsplit("}", 1)[-1]


def _relationship_targets(rels_xml: bytes, rel_type_suffix: str) -> list[str]:
    try:
        root = _xml_fromstring(rels_xml)
    except ParseError:
        return []
    targets: list[str] = []
    for rel in root:
        if _local_xml_tag(rel.tag) != "Relationship":
            continue
        rel_type = str(rel.attrib.get("Type") or "")
        if not rel_type.endswith(rel_type_suffix):
            continue
        target = str(rel.attrib.get("Target") or "").strip()
        if target:
            targets.append(target)
    return targets


def _resolve_ooxml_path(source_member: str, target: str) -> str:
    normalized = source_member.replace("\\", "/")
    if "/_rels/" in normalized:
        prefix, rels_name = normalized.split("/_rels/", 1)
        owner_name = rels_name[:-5] if rels_name.endswith(".rels") else rels_name
        normalized = f"{prefix}/{owner_name}"
    base_dir = posixpath.dirname(normalized)
    joined = posixpath.normpath(posixpath.join(base_dir, target.replace("\\", "/")))
    return joined.lstrip("/")


def _list_ooxml_media_members(payload: bytes) -> list[str]:
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            return sorted(
                name
                for name in archive.namelist()
                if name.startswith("xl/media/") and not name.endswith("/")
            )
    except Exception:
        return []


def _media_members_from_sheet_rels(
    archive: zipfile.ZipFile,
    names: set[str],
    rels_member: str,
) -> list[str]:
    """Collect xl/media/* paths linked from a worksheet via drawing or VML relationships."""
    if rels_member not in names:
        return []
    media_members: list[str] = []
    seen: set[str] = set()
    for rel_suffix in ("/drawing", "/vmlDrawing"):
        for drawing_target in _relationship_targets(archive.read(rels_member), rel_suffix):
            drawing_member = _resolve_ooxml_path(rels_member, drawing_target)
            drawing_rels_member = posixpath.join(
                posixpath.dirname(drawing_member),
                "_rels",
                f"{PurePosixPath(drawing_member).name}.rels",
            )
            if drawing_rels_member not in names:
                continue
            image_targets = _relationship_targets(archive.read(drawing_rels_member), "/image")
            for image_target in image_targets:
                media_member = _resolve_ooxml_path(drawing_rels_member, image_target)
                if media_member in names and media_member not in seen:
                    seen.add(media_member)
                    media_members.append(media_member)
    return media_members


def _ooxml_sheet_media_map(payload: bytes) -> dict[str, list[str]]:
    """Map worksheet title -> xl/media/* member paths via drawing/VML relationships."""
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            names = set(archive.namelist())
            workbook_xml = archive.read("xl/workbook.xml")
            workbook_root = _xml_fromstring(workbook_xml)
            sheet_rid_to_name: dict[str, str] = {}
            for node in workbook_root.iter():
                if _local_xml_tag(node.tag) != "sheet":
                    continue
                name = str(node.attrib.get("name") or "").strip()
                rel_id = str(node.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id") or "").strip()
                if name and rel_id:
                    sheet_rid_to_name[rel_id] = name

            workbook_rels = archive.read("xl/_rels/workbook.xml.rels")
            sheet_member_to_name: dict[str, str] = {}
            for rel in _xml_fromstring(workbook_rels):
                if _local_xml_tag(rel.tag) != "Relationship":
                    continue
                rel_id = str(rel.attrib.get("Id") or "").strip()
                target = str(rel.attrib.get("Target") or "").strip()
                if rel_id in sheet_rid_to_name and target:
                    sheet_member = _resolve_ooxml_path("xl/workbook.xml", target)
                    sheet_member_to_name[sheet_member] = sheet_rid_to_name[rel_id]

            media_by_sheet: dict[str, list[str]] = {}
            for sheet_member, sheet_name in sheet_member_to_name.items():
                rels_member = posixpath.join(posixpath.dirname(sheet_member), "_rels", f"{PurePosixPath(sheet_member).name}.rels")
                for media_member in _media_members_from_sheet_rels(archive, names, rels_member):
                    media_by_sheet.setdefault(sheet_name, []).append(media_member)
            return media_by_sheet
    except Exception:
        return {}


def _embedded_image_from_bytes(
    *,
    source_filename: str,
    sheet_name: str,
    index: int,
    payload: bytes,
    member_path: str,
) -> EmbeddedWorkbookImage:
    extension = Path(member_path).suffix.lower() or ".png"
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


def _image_from_openpyxl(
    image: Any,
    *,
    source_filename: str,
    sheet_name: str,
    index: int,
    workbook_payload: bytes | None = None,
) -> EmbeddedWorkbookImage | None:
    path_hint = str(getattr(image, "path", "") or "")
    payload: bytes | None = None
    data_fn = getattr(image, "_data", None)
    if callable(data_fn):
        try:
            raw = data_fn()
            if isinstance(raw, (bytes, bytearray)):
                payload = bytes(raw)
        except Exception:
            payload = None
    if not payload and workbook_payload and path_hint:
        payload = _read_zip_member(workbook_payload, path_hint)
    if not payload:
        return None

    fmt = str(getattr(image, "format", "") or "").lower().strip(".")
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
                workbook_payload=payload,
            )
            if parsed is not None:
                images.append(parsed)
    return images


def _extract_ooxml_zip_images(
    payload: bytes,
    *,
    source_filename: str,
    worksheet_filter: set[str] | None,
) -> list[EmbeddedWorkbookImage]:
    media_by_sheet = _ooxml_sheet_media_map(payload)
    if not media_by_sheet:
        try:
            with zipfile.ZipFile(io.BytesIO(payload)) as archive:
                media_members = sorted(
                    name
                    for name in archive.namelist()
                    if name.startswith("xl/media/") and not name.endswith("/")
                )
        except Exception:
            media_members = []
        if media_members:
            media_by_sheet = {"Workbook": media_members}

    images: list[EmbeddedWorkbookImage] = []
    for sheet_name, media_members in media_by_sheet.items():
        if worksheet_filter is not None and sheet_name not in worksheet_filter:
            continue
        for index, media_member in enumerate(media_members, start=1):
            blob = _read_zip_member(payload, media_member)
            if not blob:
                continue
            images.append(
                _embedded_image_from_bytes(
                    source_filename=source_filename,
                    sheet_name=sheet_name,
                    index=index,
                    payload=blob,
                    member_path=media_member,
                )
            )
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


def _source_stem_from_asset_filename(filename: str) -> str:
    marker = "__embedded_"
    if marker in filename:
        return filename.split(marker, 1)[0].rsplit("__", 1)[0]
    return Path(filename).stem


def _merge_embedded_workbook_images(*groups: list[EmbeddedWorkbookImage]) -> list[EmbeddedWorkbookImage]:
    """Merge extraction results, dedupe by sheet + payload, and re-index per worksheet."""
    import hashlib

    merged: list[EmbeddedWorkbookImage] = []
    seen: set[tuple[str, str]] = set()
    for images in groups:
        for image in images:
            payload_hash = hashlib.sha256(image.payload).hexdigest()
            key = (image.sheet_name, payload_hash)
            if key in seen:
                continue
            seen.add(key)
            merged.append(image)

    by_sheet: dict[str, list[EmbeddedWorkbookImage]] = {}
    for image in merged:
        by_sheet.setdefault(image.sheet_name, []).append(image)

    reindexed: list[EmbeddedWorkbookImage] = []
    for sheet_name in sorted(by_sheet.keys()):
        source_stem = _source_stem_from_asset_filename(by_sheet[sheet_name][0].filename)
        for index, image in enumerate(by_sheet[sheet_name], start=1):
            reindexed.append(
                EmbeddedWorkbookImage(
                    sheet_name=sheet_name,
                    index=index,
                    filename=_asset_filename(source_stem, sheet_name, index, image.extension),
                    payload=image.payload,
                    content_type=image.content_type,
                    extension=image.extension,
                )
            )
    return reindexed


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
    skip_worksheet_names: list[str] | None = None,
) -> list[EmbeddedWorkbookImage]:
    """Return worksheet-embedded images from an Excel workbook payload."""
    if not payload or not is_workbook_image_candidate(filename, payload):
        return []

    skip_terms = asset_image_skip_worksheet_terms(skip_worksheet_names)
    worksheet_filter = _normalize_worksheet_filter(worksheet_names)
    ext = Path(filename or "").suffix.lower()
    is_zip = payload[:4] == _ZIP_SIGNATURE
    is_legacy_xls = payload[:8] == _LEGACY_XLS and not is_zip

    if is_zip or ext in _OOXML_EXTENSIONS:
        zip_images = _extract_ooxml_zip_images(
            payload,
            source_filename=filename,
            worksheet_filter=worksheet_filter,
        )
        all_media = _list_ooxml_media_members(payload)
        openpyxl_images: list[EmbeddedWorkbookImage] = []
        # Zip traversal is much faster on large workbooks; only fall back to openpyxl
        # when OOXML relationships did not surface every xl/media/* member.
        if not zip_images or len(zip_images) < len(all_media):
            try:
                openpyxl_images = _extract_openpyxl_images(
                    payload,
                    source_filename=filename,
                    worksheet_filter=worksheet_filter,
                )
            except Exception:
                openpyxl_images = []
        images = _merge_embedded_workbook_images(zip_images, openpyxl_images)
        if images:
            return _asset_eligible_workbook_images(images, skip_terms=skip_terms)

    if is_legacy_xls or (ext == ".xls" and not is_zip):
        return _asset_eligible_workbook_images(
            _extract_legacy_xls_images(
                payload,
                source_filename=filename,
                worksheet_filter=worksheet_filter,
            ),
            skip_terms=skip_terms,
        )

    return []


def embedded_image_hash(image: EmbeddedWorkbookImage) -> str:
    """Stable per-worksheet hash so identical bytes on different sheets stay distinct."""
    import hashlib

    key = f"{image.sheet_name}\0{image.index}\0".encode("utf-8") + image.payload
    return hashlib.sha256(key).hexdigest().lower()
