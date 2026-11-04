"""Parse KMZ/KML placemarks for All Flow pin locations (TMC and ATR)."""

from __future__ import annotations

import io
import re
import zipfile
from typing import Any

from defusedxml import ElementTree as ET

_LOC_HYPHEN_RE = re.compile(r"-(\d{1,3})(?=\(|$|-|\.|\s|_)", re.IGNORECASE)
_LOC_UNDER_RE = re.compile(r"_(\d{1,3})(?=_|$|\s|-)", re.IGNORECASE)
_LOC_WORD_RE = re.compile(r"\bloc(?:ation)?\s*[#:]?\s*(\d{1,3})\b", re.IGNORECASE)
_LOC_TRAILING_RE = re.compile(r"(?:^|[\s/])(\d{1,3})$")
_STUDY_PREFIX_RE = re.compile(r"^\s*(TMC|ATR)\b", re.IGNORECASE)


def _local(tag: str | None) -> str:
    if not tag:
        return ""
    return tag.rsplit("}", 1)[-1]


def _text(el: ET.Element | None) -> str:
    if el is None or el.text is None:
        return ""
    return " ".join(str(el.text).split()).strip()


def normalize_loc_index(raw: str | None) -> str:
    token = str(raw or "").strip()
    if not token:
        return ""
    if token.isdigit():
        return str(int(token)).zfill(3)
    return token


def extract_loc_code_from_placemark_label(label: str | None) -> str:
    """Mirror frontend extractLocCodeFromPlacemarkLabel (TMC-001 → 001)."""
    raw = str(label or "").strip()
    if not raw:
        return ""
    if re.fullmatch(r"\d{1,3}", raw):
        return normalize_loc_index(raw)

    hyphen = list(_LOC_HYPHEN_RE.finditer(raw))
    if hyphen:
        return normalize_loc_index(hyphen[-1].group(1))

    under = list(_LOC_UNDER_RE.finditer(raw))
    if under:
        return normalize_loc_index(under[-1].group(1))

    loc_word = _LOC_WORD_RE.search(raw)
    if loc_word:
        return normalize_loc_index(loc_word.group(1))

    trailing = _LOC_TRAILING_RE.search(raw)
    if trailing:
        return normalize_loc_index(trailing.group(1))

    return ""


def infer_study_type(*, name: str, folder: str | None = None) -> str | None:
    """Return 'TMC' / 'ATR' from placemark name prefix or parent folder."""
    for candidate in (name, folder or ""):
        match = _STUDY_PREFIX_RE.match(candidate or "")
        if match:
            return match.group(1).upper()
        token = str(candidate or "").strip().upper()
        if token in {"TMC", "ATR"}:
            return token
    return None


def _parse_coordinate_pair(text: str | None) -> tuple[float, float] | None:
    parts = str(text or "").strip().split()
    if not parts:
        return None
    bits = parts[0].split(",")
    if len(bits) < 2:
        return None
    try:
        lon = float(bits[0])
        lat = float(bits[1])
    except ValueError:
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    return lat, lon


def _pick_primary_kml_name(names: list[str]) -> str | None:
    kmls = [n for n in names if n.lower().endswith(".kml") and not n.endswith("/")]
    if not kmls:
        return None
    for n in kmls:
        if n.lower().endswith("doc.kml") or n.lower() == "doc.kml":
            return n
    return kmls[0]


def _kml_bytes_from_kmz_or_kml(data: bytes, filename: str | None = None) -> bytes:
    name = str(filename or "").lower()
    # Plain KML
    if name.endswith(".kml") or data.lstrip().startswith(b"<") or data.lstrip().startswith(b"\xef\xbb\xbf<"):
        # Heuristic: if it looks like zip, try KMZ first
        if data[:2] == b"PK":
            pass
        else:
            return data

    if data[:2] != b"PK":
        # Treat as KML text
        return data

    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        primary = _pick_primary_kml_name(zf.namelist())
        if not primary:
            raise ValueError("KMZ has no .kml document inside.")
        return zf.read(primary)


def _folder_name_for_placemark(placemark: ET.Element, parents: dict[ET.Element, ET.Element | None]) -> str:
    node: ET.Element | None = placemark
    while node is not None:
        parent = parents.get(node)
        if parent is not None and _local(parent.tag) == "Folder":
            for child in list(parent):
                if _local(child.tag) == "name":
                    return _text(child)
            return ""
        node = parent
    return ""


def _build_parent_map(root: ET.Element) -> dict[ET.Element, ET.Element | None]:
    parents: dict[ET.Element, ET.Element | None] = {root: None}
    stack = [root]
    while stack:
        el = stack.pop()
        for child in list(el):
            parents[child] = el
            stack.append(child)
    return parents


def parse_kml_placemarks(kml_text: str) -> list[dict[str, Any]]:
    """Parse Point placemarks from KML XML text."""
    text = str(kml_text or "")
    if not text.strip():
        raise ValueError("KML file is empty.")
    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:
        raise ValueError(f"Not a valid KML document: {exc}") from exc

    parents = _build_parent_map(root)
    out: list[dict[str, Any]] = []

    for el in root.iter():
        if _local(el.tag) != "Placemark":
            continue

        name = ""
        description = ""
        for child in list(el):
            tag = _local(child.tag)
            if tag == "name":
                name = _text(child)
            elif tag == "description":
                description = _text(child)

        point_el = None
        for child in el.iter():
            if _local(child.tag) == "Point":
                point_el = child
                break
        if point_el is None:
            continue

        coord_text = ""
        for child in point_el.iter():
            if _local(child.tag) == "coordinates":
                coord_text = _text(child)
                break
        coords = _parse_coordinate_pair(coord_text)
        if not coords:
            continue

        folder = _folder_name_for_placemark(el, parents)
        code = extract_loc_code_from_placemark_label(name) or extract_loc_code_from_placemark_label(description)
        study = infer_study_type(name=name, folder=folder)
        out.append(
            {
                "name": name or "Pin",
                "description": description,
                "folder": folder,
                "lat": coords[0],
                "lng": coords[1],
                "location_index": code,
                "study_type": study,
            }
        )
    return out


def parse_kmz_or_kml_bytes(data: bytes, filename: str | None = None) -> list[dict[str, Any]]:
    """Parse Point placemarks from KMZ (zip) or KML bytes."""
    if not data:
        raise ValueError("KMZ/KML file is empty.")
    kml_bytes = _kml_bytes_from_kmz_or_kml(data, filename=filename)
    # Strip BOM if present
    if kml_bytes.startswith(b"\xef\xbb\xbf"):
        kml_bytes = kml_bytes[3:]
    return parse_kml_placemarks(kml_bytes.decode("utf-8", errors="replace"))


def atr_loc_index(raw: str | None) -> str:
    """ATR identity: 001 / ATR-001 / a1 → a001. Never collapses to TMC 001."""
    token = str(raw or "").strip()
    if not token:
        return ""
    prefixed = re.fullmatch(r"a(\d{1,3})$", token, re.IGNORECASE)
    if prefixed:
        return f"a{normalize_loc_index(prefixed.group(1))}"
    code = normalize_loc_index(token)
    if code.isdigit():
        return f"a{code}"
    return ""


def tmc_placemarks(placemarks: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Keep TMC pins with a resolvable location_index."""
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for pm in placemarks or []:
        study = str(pm.get("study_type") or "").upper()
        code = normalize_loc_index(pm.get("location_index"))
        if study != "TMC" or not code:
            continue
        if code in seen:
            # Last TMC pin for a given index wins (matches KMZ re-plot overwrite).
            out = [row for row in out if row.get("location_index") != code]
        seen.add(code)
        row = dict(pm)
        row["location_index"] = code
        row["study_type"] = "TMC"
        out.append(row)
    return out


def atr_placemarks(
    placemarks: list[dict[str, Any]] | None,
    *,
    force_atr: bool = False,
) -> list[dict[str, Any]]:
    """Keep ATR pins as a001 so they never share TMC 001.

    Map-controls overlay passes force_atr=True: this file is ATR-only, so every
    point with a loc index becomes a001 even without an ATR folder/name.
    """
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for pm in placemarks or []:
        study = str(pm.get("study_type") or "").upper()
        if not force_atr and study != "ATR":
            continue
        code = atr_loc_index(pm.get("location_index"))
        if not code:
            continue
        if code in seen:
            out = [row for row in out if row.get("location_index") != code]
        seen.add(code)
        row = dict(pm)
        row["location_index"] = code
        row["study_type"] = "ATR"
        out.append(row)
    return out
