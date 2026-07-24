"""Universal deliverable count template (CSV + XLSX) — simple date/time rows with project header lines."""

from __future__ import annotations

import csv
import io
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from app.deliverable.deliverable_parse import ParsedDeliverable, _interval_type_name, _truncate_appendix_rows
from app.services.project_identity import parse_project_code

_DATA_HEADERS = ("date", "time", "direction", "class", "count", "speed")

_COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "project_id": ("project_id", "project id", "project"),
    "location_id": ("location_id", "location id"),
    "location_name": ("location", "location_name", "location name"),
    "date": ("date",),
    "time": ("time",),
    "direction": ("direction", "movement", "movement_code", "turn"),
    "class": ("class", "class_code", "vehicle_class"),
    "count": ("count", "value", "volume"),
    "speed": ("speed", "speed_mph", "speed (mph)"),
    "deliverable_type": ("deliverable_type", "type"),
    "metric_name": ("metric_name", "metric"),
    "notes": ("notes", "comment"),
}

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

_SPEED_BIN_RE = re.compile(r"^\d")


def _universal_template_rows(*, include_examples: bool = True) -> list[list[str]]:
    rows: list[list[str]] = [
        ["Project ID:", "", "", "", "", ""],
        ["Location ID:", "", "", "", "", ""],
        ["Location:", "", "", "", "", ""],
        ["", "", "", "", "", ""],
        list(_DATA_HEADERS),
    ]
    if include_examples:
        rows.extend(
            [
                ["8/12/2025", "23:45", "", "13", "0", ""],
                ["8/13/2025", "7:30", "", "1", "12", ""],
                ["6/10/2025", "7:00", "NBL", "2", "8", ""],
                ["6/10/2025", "7:00", "NBT", "2", "42", ""],
                ["6/10/2025", "7:00", "NBR", "2", "3", ""],
                ["6/10/2025", "7:00", "EB", "2", "55", ""],
                ["6/10/2025", "7:00", "NB", "2", "6", ""],
            ]
        )
    return rows


def manual_template_csv_bytes(*, include_examples: bool = True) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    for row in _universal_template_rows(include_examples=include_examples):
        writer.writerow(row)
    return buf.getvalue().encode("utf-8-sig")


def manual_template_xlsx_bytes(*, include_examples: bool = True) -> bytes:
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Counts"
    for row in _universal_template_rows(include_examples=include_examples):
        ws.append(row)
    ws_help = wb.create_sheet("How to fill in")
    ws_help.append(["Universal deliverable count sheet"])
    ws_help.append([""])
    for line in (
        "Fill Project ID, Location ID, and Location on the first three lines.",
        "Enter one row per count interval under the date/time headers.",
        "Direction = turn code (NBL) or approach (NB, EB). Class = vehicle class number.",
        "Use Count for volumes. Use Speed only for speed readings.",
        "Delete example rows before uploading.",
        "Upload count data as CSV/XLSX. Upload PDF, images, KMZ, DOCX, etc. as project files — no template needed.",
    ):
        ws_help.append([line])
    ws_help.column_dimensions["A"].width = 88
    for idx, header in enumerate(_DATA_HEADERS, start=1):
        letter = ws.cell(5, idx).column_letter
        ws.column_dimensions[letter].width = max(12, len(header) + 2)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def template_download_filename(*, ext: str = "csv") -> str:
    suffix = ext.lstrip(".")
    return f"universal_deliverable_template.{suffix}"


# Backward compatibility for older imports/tests
TEMPLATE_COLUMNS: tuple[str, ...] = _DATA_HEADERS


def _header_keys(fieldnames: list[str] | None) -> set[str]:
    return {str(name or "").strip().lower() for name in (fieldnames or [])}


def _resolve_field_map(fieldnames: list[str] | None) -> dict[str, str]:
    raw_map = {str(name or "").strip().lower(): name for name in (fieldnames or [])}
    logical: dict[str, str] = {}
    for logical_name, aliases in _COLUMN_ALIASES.items():
        for alias in aliases:
            src = raw_map.get(alias.lower())
            if src:
                logical[logical_name] = src
                break
    return logical


def _preamble_value(rows: list[list[str]], label: str) -> str:
    target = label.strip().lower().rstrip(":")
    for row in rows:
        if not row:
            continue
        head = str(row[0] or "").strip().lower().rstrip(":")
        if head != target:
            continue
        for cell in row[1:]:
            text = str(cell or "").strip()
            if text:
                return text
    return ""


def _read_csv_matrix(text: str) -> list[list[str]]:
    reader = csv.reader(io.StringIO(text))
    return [list(row) for row in reader]


def _parse_ts(text: str) -> datetime | None:
    raw = str(text or "").strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00").replace(" ", "T", 1)).replace(tzinfo=None)
    except ValueError:
        pass
    for fmt in (
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%Y %H:%M",
        "%m/%d/%Y",
        "%Y-%m-%d",
    ):
        try:
            return datetime.strptime(raw[:19], fmt)
        except ValueError:
            continue
    return None


def _combine_date_time(date_raw: str, time_raw: str) -> datetime | None:
    date_part = _parse_ts(date_raw)
    if date_part is None:
        return None
    time_text = str(time_raw or "").strip()
    if not time_text:
        return date_part
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            time_part = datetime.strptime(time_text[:8], fmt).time()
            return datetime.combine(date_part.date(), time_part)
        except ValueError:
            continue
    combined = _parse_ts(f"{date_raw} {time_raw}")
    return combined


def _parse_decimal(text: str) -> Decimal | None:
    raw = str(text or "").strip()
    if not raw:
        return None
    try:
        return Decimal(raw)
    except InvalidOperation:
        return None


def _class_code(raw: str) -> str:
    text = str(raw or "").strip()
    if not text:
        return "Auto"
    if text.isdigit():
        return f"FHWA{text}"
    return text


def _infer_metric_name(*, speed_val: Decimal | None, count_val: Decimal | None, class_code: str, explicit: str) -> str:
    if explicit:
        return explicit
    if speed_val is not None and count_val is None:
        return "Speed Observation"
    if class_code and _SPEED_BIN_RE.match(class_code.strip()):
        return "Speed Bin Count"
    return "Volume Count"


def looks_like_manual_template(payload: bytes) -> bool:
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError:
        return False
    matrix = _read_csv_matrix(text)
    if not matrix:
        return False
    header_row = next((row for row in matrix if _header_keys(row) >= {"date", "count"}), None)
    if header_row is not None:
        return True
    reader = csv.reader(io.StringIO(text))
    try:
        header = next(reader)
    except StopIteration:
        return False
    cols = _header_keys(header)
    if _LEGACY_TEMPLATE_HEADERS.issubset(cols):
        return True
    field_map = _resolve_field_map(header)
    return "date" in field_map and ("count" in field_map or "speed" in field_map)


def parse_manual_template_csv(
    filename: str,
    payload: bytes,
    project_hint: str | None,
) -> ParsedDeliverable:
    text = payload.decode("utf-8-sig")
    matrix = _read_csv_matrix(text)
    if not matrix:
        raise ValueError("Manual template CSV is missing rows.")

    preamble = matrix
    header_idx = 0
    field_map: dict[str, str] = {}
    for idx, row in enumerate(matrix):
        candidate = _resolve_field_map(row)
        if "date" in candidate and ("count" in candidate or "speed" in candidate):
            header_idx = idx
            field_map = candidate
            preamble = matrix[:idx]
            break

    if not field_map:
        reader = csv.DictReader(io.StringIO(text))
        if not reader.fieldnames:
            raise ValueError("Manual template CSV is missing a header row.")
        field_map = _resolve_field_map(reader.fieldnames)
        if "date" not in field_map or ("count" not in field_map and "speed" not in field_map):
            raise ValueError("Manual template CSV missing date and count (or speed) columns.")

    study_meta: dict[str, Any] = {}
    project_id = _preamble_value(preamble, "Project ID") or _preamble_value(preamble, "project_id")
    location_id = _preamble_value(preamble, "Location ID")
    location_name = _preamble_value(preamble, "Location")
    if project_id:
        study_meta["project_id"] = project_id
    if location_id:
        study_meta["location_id"] = location_id
    if location_name:
        study_meta["location_name"] = location_name
        study_meta["location_on"] = location_name

    headers = [field_map[key] for key in field_map]
    data_rows = matrix[header_idx + 1 :] if header_idx else []

    def cell(row_map: dict[str, str], logical: str) -> str:
        src = field_map.get(logical)
        if not src:
            return ""
        return str(row_map.get(src) or "").strip()

    interval_rows: list[dict[str, Any]] = []
    first_ts: datetime | None = None

    for source_row, raw in enumerate(data_rows, start=header_idx + 2):
        if not any(str(v or "").strip() for v in raw):
            continue
        row_map = {}
        for i, header in enumerate(matrix[header_idx]):
            row_map[header] = raw[i] if i < len(raw) else ""

        notes = cell(row_map, "notes")
        if notes.upper().startswith("EXAMPLE"):
            continue

        deliverable_type = cell(row_map, "deliverable_type")
        if deliverable_type and "deliverable_type" not in study_meta:
            study_meta["deliverable_type"] = deliverable_type
        row_project = cell(row_map, "project_id") or project_id or project_hint
        if row_project and "project_id" not in study_meta:
            study_meta["project_id"] = row_project

        ts = _combine_date_time(cell(row_map, "date"), cell(row_map, "time"))
        count_val = _parse_decimal(cell(row_map, "count"))
        speed_val = _parse_decimal(cell(row_map, "speed"))
        value = count_val if count_val is not None else speed_val
        if ts is None or value is None:
            continue
        if first_ts is None:
            first_ts = ts

        class_code = _class_code(cell(row_map, "class"))
        metric_name = _infer_metric_name(
            speed_val=speed_val,
            count_val=count_val,
            class_code=class_code,
            explicit=cell(row_map, "metric_name"),
        )
        direction_or_move = cell(row_map, "direction") or None

        interval_rows.append(
            {
                "source_row": source_row,
                "obs_timestamp": ts.isoformat(),
                "movement_code": direction_or_move,
                "direction": direction_or_move,
                "class_code": class_code,
                "metric_name": metric_name,
                "value": str(value),
            }
        )

    if not interval_rows:
        raise ValueError("Manual template CSV has no data rows with date/time and count (or speed).")

    deliv_type = study_meta.get("deliverable_type") or "Other Final Deliverable"
    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name=deliv_type,
        project_code=parse_project_code(study_meta.get("project_id") or project_hint or filename),
        study_date=first_ts,
        interval=first_ts,
        location_index=study_meta.get("location_id"),
        parse_summary={
            "format": "manual_template_csv",
            "interval_type_name": _interval_type_name(None),
            "study": study_meta,
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
        },
    )
