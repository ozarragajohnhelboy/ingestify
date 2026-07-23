"""Universal long-format deliverable template (CSV + XLSX) for manual entry / fallback ingest."""

from __future__ import annotations

import csv
import io
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from app.deliverable.deliverable_parse import ParsedDeliverable, _interval_type_name, _truncate_appendix_rows
from app.services.project_identity import parse_project_code

# Required for recognition as the universal manual template
_TEMPLATE_HEADERS = frozenset(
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

# Full header order for the downloadable Data sheet / CSV
TEMPLATE_COLUMNS: tuple[str, ...] = (
    # Study / location (→ tbl_deliv_job_trans)
    "project_id",
    "deliverable_type",
    "segment_id",
    "node_id",
    "station_id",
    "intersection_int_id",
    "location_on",
    "location_from",
    "location_to",
    "city",
    "borough_code",
    "control_type",
    "latitude",
    "longitude",
    "machine_number",
    "interval_min",
    "worksheet",
    # Observation (→ tbl_deliv_object + dims)
    "obs_timestamp",
    "metric_name",
    "value",
    "movement_code",
    "direction",
    "lane",
    "segment",
    "approach",
    "class_code",
    "fhwa_class_number",
    "notes",
)

_OPTIONAL_STUDY_COLS = (
    "segment_id",
    "node_id",
    "station_id",
    "intersection_int_id",
    "location_on",
    "location_from",
    "location_to",
    "city",
    "borough_code",
    "control_type",
    "latitude",
    "longitude",
    "machine_number",
    "notes",
    "worksheet",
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

METRIC_NAMES: tuple[tuple[str, str], ...] = (
    ("Volume Count", "vehicles"),
    ("Pedestrian Count", "peds"),
    ("Bike Count", "bikes"),
    ("Speed Observation", "mph"),
    ("Speed Bin Count", "vehicles"),
)

COMMON_MOVEMENTS: tuple[str, ...] = (
    "NBL",
    "NBT",
    "NBR",
    "NUL",
    "SBL",
    "SBT",
    "SBR",
    "SUL",
    "EBL",
    "EBT",
    "EBR",
    "EUL",
    "WBL",
    "WBT",
    "WBR",
    "WUL",
    "NB-L",
    "NB-T",
    "NB-R",
    "SB-L",
    "SB-T",
    "SB-R",
    "EB-L",
    "EB-T",
    "EB-R",
    "WB-L",
    "WB-T",
    "WB-R",
)

COMMON_DIRECTIONS: tuple[str, ...] = ("NB", "SB", "EB", "WB", "N", "S", "E", "W")

FHWA_CLASSES: tuple[tuple[str, str], ...] = tuple(
    (f"FHWA{i}", f"FHWA class {i}") for i in range(1, 14)
) + (("Auto", "Default / unclassified auto"), ("Ped", "Pedestrian"), ("Bike", "Bicycle"))


def _example_rows() -> list[list[str]]:
    """One illustrative row per major deliverable family (delete before production upload)."""
    # Column index map for clarity
    c = {name: i for i, name in enumerate(TEMPLATE_COLUMNS)}

    def blank() -> list[str]:
        return [""] * len(TEMPLATE_COLUMNS)

    rows: list[list[str]] = []

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Parking"
    r[c["station_id"]] = "ZONE-1"
    r[c["location_on"]] = "Main St curb"
    r[c["city"]] = "Sample City"
    r[c["interval_min"]] = "15"
    r[c["worksheet"]] = "Data"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Volume Count"
    r[c["value"]] = "12"
    r[c["movement_code"]] = "ZONE-1"
    r[c["class_code"]] = "Auto"
    r[c["notes"]] = "EXAMPLE Parking occupancy — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Turning Movement Count"
    r[c["intersection_int_id"]] = "42"
    r[c["location_on"]] = "Main St & 1st Ave"
    r[c["interval_min"]] = "15"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Volume Count"
    r[c["value"]] = "18"
    r[c["movement_code"]] = "NBL"
    r[c["direction"]] = "NB"
    r[c["class_code"]] = "Auto"
    r[c["notes"]] = "EXAMPLE TMC — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "ATR Volume"
    r[c["station_id"]] = "STN-01"
    r[c["location_on"]] = "SR-9 MP 12.4"
    r[c["interval_min"]] = "15"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Volume Count"
    r[c["value"]] = "44"
    r[c["direction"]] = "NB"
    r[c["lane"]] = "1"
    r[c["class_code"]] = "FHWA2"
    r[c["fhwa_class_number"]] = "2"
    r[c["notes"]] = "EXAMPLE ATR volume / class — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "ATR Speed"
    r[c["station_id"]] = "STN-01"
    r[c["interval_min"]] = "15"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Speed Bin Count"
    r[c["value"]] = "7"
    r[c["direction"]] = "SB"
    r[c["class_code"]] = "35-39"
    r[c["notes"]] = "EXAMPLE speed bin — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Bikes and Peds"
    r[c["intersection_int_id"]] = "42"
    r[c["interval_min"]] = "15"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Pedestrian Count"
    r[c["value"]] = "5"
    r[c["movement_code"]] = "CROSS-N"
    r[c["class_code"]] = "Ped"
    r[c["notes"]] = "EXAMPLE peds — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Queue Length"
    r[c["intersection_int_id"]] = "42"
    r[c["interval_min"]] = "5"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Volume Count"
    r[c["value"]] = "3"
    r[c["approach"]] = "NB"
    r[c["lane"]] = "L"
    r[c["class_code"]] = "Auto"
    r[c["notes"]] = "EXAMPLE queue (value = vehicles in queue) — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Travel Time"
    r[c["segment_id"]] = "SEG-A"
    r[c["location_from"]] = "Main @ 1st"
    r[c["location_to"]] = "Main @ 5th"
    r[c["interval_min"]] = "15"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Speed Observation"
    r[c["value"]] = "28.5"
    r[c["direction"]] = "EB"
    r[c["class_code"]] = "Auto"
    r[c["notes"]] = "EXAMPLE travel time / speed — delete before upload"
    rows.append(r)

    r = blank()
    r[c["project_id"]] = "PRJ-12345"
    r[c["deliverable_type"]] = "Gap Studies"
    r[c["intersection_int_id"]] = "42"
    r[c["interval_min"]] = "15"
    r[c["obs_timestamp"]] = "2024-06-01T08:00:00"
    r[c["metric_name"]] = "Volume Count"
    r[c["value"]] = "9"
    r[c["approach"]] = "SB"
    r[c["movement_code"]] = "GAP"
    r[c["class_code"]] = "Auto"
    r[c["notes"]] = "EXAMPLE gap count — delete before upload"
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

    # --- README (skipped by config extractors) ---
    ws_readme = wb.active
    ws_readme.title = "README"
    readme_lines = [
        ["Universal Deliverable Count Template"],
        [""],
        ["How to use"],
        ["1. Keep the Data sheet headers exactly as provided (column order may change; names must match)."],
        ["2. Fill one row per observation (long format). Wide matrices (NBL/NBT/...) belong in type-specific files."],
        ["3. Set deliverable_type from the LOOKUPS sheet for every row."],
        ["4. Delete all EXAMPLE rows before uploading."],
        ["5. Upload this .xlsx (or export Data as CSV). Worksheet name is stored on tbl_deliv_job_trans for traceability."],
        [""],
        ["Required columns"],
        ["project_id, deliverable_type, interval_min, obs_timestamp, movement_code, class_code, metric_name, value"],
        [""],
        ["obs_timestamp format"],
        ["ISO-8601 preferred: 2024-06-01T08:00:00  (also accepts 2024-06-01 08:00:00)"],
        [""],
        ["Star-schema mapping"],
        ["Study fields → tbl_deliv_job_trans (incl. source_file + worksheet on ingest)"],
        ["movement_code → tbl_deliv_object.movement | class_code / metric_name → types | value → count_value/speed"],
        ["value + obs_timestamp → tbl_deliv_job_trans.interval_start + tbl_deliv_object"],
        [""],
        ["Scalability"],
        ["Add new deliverable types by using Other Final Deliverable or extending LOOKUPS + configs/*.json."],
        ["Vendor files (PRN, Synchro, Traffix, NDS, ALG) should use their native layout — configs auto-detect them."],
    ]
    for row in readme_lines:
        ws_readme.append(row)
    ws_readme.column_dimensions["A"].width = 110

    # --- LOOKUPS ---
    ws_lookups = wb.create_sheet("LOOKUPS")
    ws_lookups.append(["category", "code", "description"])
    for name in DELIVERABLE_TYPES:
        ws_lookups.append(["deliverable_type", name, "Allowed deliverable_type value"])
    for metric, unit in METRIC_NAMES:
        ws_lookups.append(["metric_name", metric, f"Unit: {unit}"])
    for code in COMMON_MOVEMENTS:
        ws_lookups.append(["movement_code", code, "Common movement / turn code"])
    for code in COMMON_DIRECTIONS:
        ws_lookups.append(["direction", code, "Approach / travel direction"])
    for code, desc in FHWA_CLASSES:
        ws_lookups.append(["class_code", code, desc])
    for minutes in (1, 5, 15, 30, 60):
        ws_lookups.append(["interval_min", str(minutes), "Common count interval (minutes)"])
    ws_lookups.column_dimensions["A"].width = 18
    ws_lookups.column_dimensions["B"].width = 28
    ws_lookups.column_dimensions["C"].width = 48

    # --- Data ---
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
    cols = {str(c or "").strip().lower() for c in header}
    return _TEMPLATE_HEADERS.issubset(cols)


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


def parse_manual_template_csv(
    filename: str,
    payload: bytes,
    project_hint: str | None,
) -> ParsedDeliverable:
    text = payload.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("Manual template CSV is missing a header row.")
    field_map = {str(name or "").strip().lower(): name for name in reader.fieldnames}
    missing = _TEMPLATE_HEADERS - set(field_map)
    if missing:
        raise ValueError(f"Manual template CSV missing columns: {', '.join(sorted(missing))}")

    def cell(row: dict[str, str], key: str) -> str:
        src = field_map.get(key)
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
        # Skip instructional EXAMPLE rows still present in the downloaded template
        notes = cell(row, "notes")
        if notes.upper().startswith("EXAMPLE"):
            continue

        for col in _OPTIONAL_STUDY_COLS:
            val = cell(row, col)
            if val and col not in study_meta:
                study_meta[col] = val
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

        ts = _parse_ts(cell(row, "obs_timestamp"))
        value = _parse_decimal(cell(row, "value"))
        if ts is None or value is None:
            continue
        if first_ts is None:
            first_ts = ts

        fhwa_raw = cell(row, "fhwa_class_number")
        fhwa = None
        if fhwa_raw:
            try:
                fhwa = int(float(fhwa_raw))
            except ValueError:
                fhwa = None

        interval_rows.append(
            {
                "source_row": source_row,
                "obs_timestamp": ts.isoformat(),
                "movement_code": cell(row, "movement_code") or cell(row, "direction") or None,
                "direction": cell(row, "direction") or None,
                "lane": cell(row, "lane") or None,
                "segment": cell(row, "segment") or None,
                "approach": cell(row, "approach") or None,
                "class_code": cell(row, "class_code") or "Auto",
                "fhwa_class_number": fhwa,
                "metric_name": cell(row, "metric_name") or "Volume Count",
                "value": str(value),
                "worksheet": cell(row, "worksheet") or None,
            }
        )

    if not interval_rows:
        raise ValueError("Manual template CSV has no data rows with obs_timestamp and value.")

    deliv_type = study_meta.get("deliverable_type") or "Other Final Deliverable"
    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name=deliv_type,
        project_code=parse_project_code(study_meta.get("project_id") or project_hint or filename),
        study_date=first_ts,
        interval=first_ts,
        interval_minutes=interval_min,
        location_index=study_meta.get("intersection_int_id") or study_meta.get("station_id"),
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
