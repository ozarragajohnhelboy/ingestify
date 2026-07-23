"""Universal long-format deliverable template (CSV + XLSX) for manual entry / fallback ingest."""

from __future__ import annotations

import csv
import io
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from app.deliverable.deliverable_parse import ParsedDeliverable, _interval_type_name, _truncate_appendix_rows
from app.services.project_identity import parse_project_code

# Logical column → accepted header names (case-insensitive)
_COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "project_id": ("project_id", "project", "proj_id"),
    "deliverable_type": ("deliverable_type", "type", "deliv_type"),
    "location_id": ("location_id", "station_id", "intersection_int_id", "segment_id", "node_id", "intid"),
    "location_name": ("location_name", "location_on", "location", "site_name"),
    "city": ("city",),
    "interval_min": ("interval_min", "interval_minutes"),
    "time": ("time", "obs_timestamp", "timestamp", "interval", "date_time", "datetime"),
    "count": ("count", "value", "volume"),
    "movement": ("movement", "movement_code", "turn"),
    "direction": ("direction", "dir", "approach"),
    "class": ("class", "class_code", "vehicle_class"),
    "speed": ("speed", "speed_mph"),
    "metric_name": ("metric_name", "metric"),
    "notes": ("notes", "comment"),
    "worksheet": ("worksheet", "sheet"),
    "lane": ("lane", "lane_code", "channel"),
    "segment": ("segment",),
    "fhwa_class_number": ("fhwa_class_number", "fhwa_class"),
}

# Required to recognize the simplified universal template
_NEW_TEMPLATE_HEADERS = frozenset({"project_id", "deliverable_type", "time", "count"})

# Legacy header set (still accepted on upload)
_LEGACY_TEMPLATE_HEADERS = frozenset(
    {
        "obs_timestamp",
        "movement_code",
        "class_code",
        "metric_name",
        "value",
        "deliverable_type",
        "project_id",
        "interval_min",
    }
)

# Downloadable Data sheet / CSV column order
TEMPLATE_COLUMNS: tuple[str, ...] = (
    "project_id",
    "deliverable_type",
    "location_id",
    "location_name",
    "city",
    "interval_min",
    "time",
    "count",
    "movement",
    "direction",
    "class",
    "speed",
    "notes",
)

_OPTIONAL_STUDY_COLS = (
    "location_id",
    "location_name",
    "city",
    "notes",
)

DELIVERABLE_TYPES: tuple[str, ...] = (
    "ATR Volume",
    "ATR Speed",
    "Turning Movement Count",
    "Bikes and Peds",
    "Parking",
    "Drone",
    "Synchro",
    "Traffix",
    "PRN",
    "Queue Length",
    "Travel Time",
    "Gap Studies",
    "Other Final Deliverable",
)

COMMON_MOVEMENTS: tuple[str, ...] = (
    "NBL",
    "NBT",
    "NBR",
    "NB-L",
    "NB-T",
    "NB-R",
    "SBL",
    "SBT",
    "SBR",
    "SB-L",
    "SB-T",
    "SB-R",
    "EBL",
    "EBT",
    "EBR",
    "EB-L",
    "EB-T",
    "EB-R",
    "WBL",
    "WBT",
    "WBR",
    "WB-L",
    "WB-T",
    "WB-R",
)

COMMON_DIRECTIONS: tuple[str, ...] = ("NB", "SB", "EB", "WB", "N", "S", "E", "W")

FHWA_CLASSES: tuple[tuple[str, str], ...] = tuple(
    (f"FHWA{i}", f"FHWA class {i}") for i in range(1, 14)
) + (("Auto", "Default / unclassified"), ("Ped", "Pedestrian"), ("Bike", "Bicycle"))

_SPEED_BIN_RE = re.compile(r"^\d")


def _example_rows() -> list[list[str]]:
    """Short examples — delete before uploading real data."""
    c = {name: i for i, name in enumerate(TEMPLATE_COLUMNS)}

    def blank() -> list[str]:
        return [""] * len(TEMPLATE_COLUMNS)

    rows: list[list[str]] = []

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Turning Movement Count"
    r[c["location_id"]] = "42"
    r[c["location_name"]] = "Main St & 1st Ave"
    r[c["interval_min"]] = "15"
    r[c["time"]] = "2024-06-01T08:00:00"
    r[c["count"]] = "18"
    r[c["movement"]] = "NBL"
    r[c["direction"]] = "NB"
    r[c["class"]] = "Auto"
    r[c["notes"]] = "EXAMPLE intersection count — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "ATR Volume"
    r[c["location_id"]] = "STN-01"
    r[c["location_name"]] = "SR-9 MP 12.4"
    r[c["interval_min"]] = "15"
    r[c["time"]] = "2024-06-01T08:00:00"
    r[c["count"]] = "44"
    r[c["direction"]] = "NB"
    r[c["class"]] = "FHWA2"
    r[c["notes"]] = "EXAMPLE ATR volume — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "ATR Speed"
    r[c["location_id"]] = "STN-01"
    r[c["location_name"]] = "SR-9 MP 12.4"
    r[c["interval_min"]] = "15"
    r[c["time"]] = "2024-06-01T08:00:00"
    r[c["speed"]] = "37"
    r[c["direction"]] = "SB"
    r[c["notes"]] = "EXAMPLE speed observation — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "ATR Speed"
    r[c["location_id"]] = "STN-01"
    r[c["interval_min"]] = "15"
    r[c["time"]] = "2024-06-01T08:15:00"
    r[c["count"]] = "7"
    r[c["direction"]] = "SB"
    r[c["class"]] = "35-39"
    r[c["notes"]] = "EXAMPLE speed bin count — delete before upload"
    rows.append(r)

    return rows


def manual_template_csv_bytes() -> bytes:
    """Long-format CSV (UTF-8 BOM) — same columns as the XLSX Data sheet."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(list(TEMPLATE_COLUMNS))
    for row in _example_rows():
        writer.writerow(row)
    return buf.getvalue().encode("utf-8-sig")


def manual_template_xlsx_bytes() -> bytes:
    """Multi-sheet workbook: README + LOOKUPS + Data (upload the Data sheet or whole file)."""
    from openpyxl import Workbook

    wb = Workbook()

    ws_readme = wb.active
    ws_readme.title = "README"
    readme_lines = [
        ["Universal Count Template"],
        [""],
        ["How to use"],
        ["1. Fill one row per time interval (long format)."],
        ["2. Required: project_id, deliverable_type, time, and count (or speed for speed studies)."],
        ["3. Optional: location_id, location_name, movement, direction, class, interval_min."],
        ["4. Delete all EXAMPLE rows before uploading."],
        ["5. Upload this .xlsx or export the Data sheet as CSV."],
        [""],
        ["Columns"],
        ["project_id — your project code (e.g. PRJ-12345)"],
        ["deliverable_type — see LOOKUPS sheet (e.g. Turning Movement Count, ATR Volume)"],
        ["location_id — station, intersection, or site ID"],
        ["location_name — street name or site description"],
        ["city — optional"],
        ["interval_min — count interval in minutes (15 is common)"],
        ["time — when the count was taken (2024-06-01T08:00:00 or 2024-06-01 08:00:00)"],
        ["count — number of vehicles, bikes, peds, etc."],
        ["movement — turn code such as NBL, NB-L (optional; use for intersections)"],
        ["direction — approach such as NB, SB (optional)"],
        ["class — vehicle class such as Auto, FHWA2, Ped (optional)"],
        ["speed — speed in mph when recording a speed observation instead of a count (optional)"],
        [""],
        ["Tips"],
        ["Use count for volumes. Use speed for individual speed readings."],
        ["For speed bins (e.g. 35–39 mph), put the bin label in class and the vehicle count in count."],
        ["Vendor-native files (PRN, Synchro, NDS, etc.) can be uploaded directly — no template needed."],
    ]
    for row in readme_lines:
        ws_readme.append(row)
    ws_readme.column_dimensions["A"].width = 95

    ws_lookups = wb.create_sheet("LOOKUPS")
    ws_lookups.append(["category", "code", "description"])
    for name in DELIVERABLE_TYPES:
        ws_lookups.append(["deliverable_type", name, "Allowed deliverable_type value"])
    for code in COMMON_MOVEMENTS:
        ws_lookups.append(["movement", code, "Common turn / movement code"])
    for code in COMMON_DIRECTIONS:
        ws_lookups.append(["direction", code, "Approach / travel direction"])
    for code, desc in FHWA_CLASSES:
        ws_lookups.append(["class", code, desc])
    for minutes in (1, 5, 15, 30, 60):
        ws_lookups.append(["interval_min", str(minutes), "Common count interval (minutes)"])
    ws_lookups.column_dimensions["A"].width = 18
    ws_lookups.column_dimensions["B"].width = 28
    ws_lookups.column_dimensions["C"].width = 48

    ws_data = wb.create_sheet("Data")
    ws_data.append(list(TEMPLATE_COLUMNS))
    for row in _example_rows():
        ws_data.append(row)
    for idx, _name in enumerate(TEMPLATE_COLUMNS, start=1):
        letter = ws_data.cell(1, idx).column_letter
        ws_data.column_dimensions[letter].width = max(12, min(22, len(_name) + 2))

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _header_keys(fieldnames: list[str] | None) -> set[str]:
    return {str(name or "").strip().lower() for name in (fieldnames or [])}


def _resolve_field_map(fieldnames: list[str] | None) -> dict[str, str]:
    """Map logical column name → actual header string from the file."""
    raw_map = {str(name or "").strip().lower(): name for name in (fieldnames or [])}
    logical: dict[str, str] = {}
    for logical_name, aliases in _COLUMN_ALIASES.items():
        for alias in aliases:
            src = raw_map.get(alias.lower())
            if src:
                logical[logical_name] = src
                break
    return logical


def _missing_logical_columns(field_map: dict[str, str]) -> list[str]:
    missing: list[str] = []
    for required in ("project_id", "deliverable_type", "time"):
        if required not in field_map:
            missing.append(required)
    if "count" not in field_map and "speed" not in field_map:
        missing.append("count or speed")
    return missing


def looks_like_manual_template(payload: bytes) -> bool:
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError:
        return False
    reader = csv.reader(io.StringIO(text))
    try:
        header = next(reader)
    except StopIteration:
        return False
    cols = _header_keys(header)
    if _NEW_TEMPLATE_HEADERS.issubset(cols):
        return True
    if _LEGACY_TEMPLATE_HEADERS.issubset(cols):
        return True
    field_map = _resolve_field_map(header)
    return not _missing_logical_columns(field_map)


def _parse_ts(text: str) -> datetime | None:
    raw = str(text or "").strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00").replace(" ", "T", 1)).replace(tzinfo=None)
    except ValueError:
        pass
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%m/%d/%Y %H:%M:%S", "%m/%d/%Y %H:%M"):
        try:
            return datetime.strptime(raw[:19], fmt)
        except ValueError:
            continue
    return None


def _parse_decimal(text: str) -> Decimal | None:
    raw = str(text or "").strip()
    if not raw:
        return None
    try:
        return Decimal(raw)
    except InvalidOperation:
        return None


def _infer_metric_name(*, speed_val: Decimal | None, count_val: Decimal | None, class_code: str, explicit: str) -> str:
    if explicit:
        return explicit
    if speed_val is not None and count_val is None:
        return "Speed Observation"
    if class_code and _SPEED_BIN_RE.match(class_code.strip()):
        return "Speed Bin Count"
    return "Volume Count"


def parse_manual_template_csv(
    filename: str,
    payload: bytes,
    project_hint: str | None,
) -> ParsedDeliverable:
    text = payload.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("Manual template CSV is missing a header row.")
    field_map = _resolve_field_map(reader.fieldnames)
    missing = _missing_logical_columns(field_map)
    if missing:
        raise ValueError(f"Manual template CSV missing columns: {', '.join(missing)}")

    def cell(row: dict[str, str], logical: str) -> str:
        src = field_map.get(logical)
        if not src:
            return ""
        return str(row.get(src) or "").strip()

    study_meta: dict[str, Any] = {}
    interval_rows: list[dict[str, Any]] = []
    first_ts: datetime | None = None
    interval_min: int | None = None

    for source_row, row in enumerate(reader, start=2):
        if not any(str(v or "").strip() for v in row.values()):
            continue
        notes = cell(row, "notes")
        if notes.upper().startswith("EXAMPLE"):
            continue

        for col in _OPTIONAL_STUDY_COLS:
            val = cell(row, col)
            if val and col not in study_meta:
                study_meta[col] = val
        if study_meta.get("location_name") and "location_on" not in study_meta:
            study_meta["location_on"] = study_meta["location_name"]
        loc_id = cell(row, "location_id")
        if loc_id and "location_id" not in study_meta:
            study_meta["location_id"] = loc_id

        deliverable_type = cell(row, "deliverable_type")
        if deliverable_type and "deliverable_type" not in study_meta:
            study_meta["deliverable_type"] = deliverable_type
        project_id = cell(row, "project_id") or project_hint
        if project_id and "project_id" not in study_meta:
            study_meta["project_id"] = project_id
        raw_interval = cell(row, "interval_min")
        if raw_interval and interval_min is None:
            try:
                interval_min = int(raw_interval)
                study_meta["interval_min"] = interval_min
            except ValueError:
                pass

        ts = _parse_ts(cell(row, "time"))
        count_val = _parse_decimal(cell(row, "count"))
        speed_val = _parse_decimal(cell(row, "speed"))
        value = count_val if count_val is not None else speed_val
        if ts is None or value is None:
            continue
        if first_ts is None:
            first_ts = ts

        class_code = cell(row, "class") or "Auto"
        metric_name = _infer_metric_name(
            speed_val=speed_val,
            count_val=count_val,
            class_code=class_code,
            explicit=cell(row, "metric_name"),
        )
        movement = cell(row, "movement") or cell(row, "direction") or None

        interval_rows.append(
            {
                "source_row": source_row,
                "obs_timestamp": ts.isoformat(),
                "movement_code": movement,
                "direction": cell(row, "direction") or None,
                "lane": cell(row, "lane") or None,
                "segment": cell(row, "segment") or None,
                "class_code": class_code,
                "fhwa_class_number": None,
                "metric_name": metric_name,
                "value": str(value),
                "worksheet": cell(row, "worksheet") or None,
            }
        )

    if not interval_rows:
        raise ValueError("Manual template CSV has no data rows with time and count (or speed).")

    deliv_type = study_meta.get("deliverable_type") or "Other Final Deliverable"
    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name=deliv_type,
        project_code=parse_project_code(study_meta.get("project_id") or project_hint or filename),
        study_date=first_ts,
        interval=first_ts,
        interval_minutes=interval_min,
        location_index=study_meta.get("location_id") or study_meta.get("intersection_int_id") or study_meta.get("station_id"),
        parse_summary={
            "format": "manual_template_csv",
            "interval_type_name": _interval_type_name(interval_min),
            "study": study_meta,
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "worksheet": study_meta.get("worksheet"),
        },
    )
