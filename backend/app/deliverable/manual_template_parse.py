"""Universal deliverable count template (CSV + XLSX) — simple date/time rows with project header lines."""

from __future__ import annotations

import csv
import io
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from app.deliverable.deliverable_parse import ParsedDeliverable, _interval_type_name, _truncate_appendix_rows
from app.services.project_identity import parse_project_code

# Template columns match the universal sheet: date, time, direction, count, class, speed.
# Class and speed stay optional at parse time; a row still plots from date plus count or speed.
_DATA_HEADERS = ("date", "time", "direction", "count", "class", "speed")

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
    width = len(_DATA_HEADERS)
    rows: list[list[str]] = [
        ["Project ID:", *([""] * (width - 1))],
        ["Location ID:", *([""] * (width - 1))],
        [""] * width,
        list(_DATA_HEADERS),
    ]
    if include_examples:
        rows.append(["2025-06-10", "07:00", "NBL", "12", "", ""])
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
        "Line 1–2: Project ID and Location ID (optional if set in the upload form).",
        "One row per interval: date, time, direction (turn or approach), count, class, and speed.",
        "Class and speed are optional. Direction examples: NBL, NBT, NB, EB. Replace the sample row with your counts (or add rows).",
        "Save as CSV or XLSX. PDF/images/KMZ still upload as project files without this template.",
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


EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE = (
    "Universal count template has no plottable count data. "
    "Add at least one row with date, time, direction, and count below the header "
    "(or keep the sample row from the downloaded template)."
)


def _is_universal_deliverable_count_template(filename: str, matrix: list[list[str]]) -> bool:
    if "universal_deliverable_template" in Path(str(filename or "")).name.lower():
        return True
    for row in matrix[:10]:
        if not row:
            continue
        head = str(row[0] or "").strip().lower().rstrip(":")
        if head in {"project id", "location id"}:
            return True
    if matrix:
        cols = _header_keys(matrix[0])
        if _LEGACY_TEMPLATE_HEADERS.issubset(cols):
            return True
    return False


def _matrix_looks_like_manual_template(matrix: list[list[str]]) -> bool:
    if not matrix:
        return False
    for row in matrix:
        if _header_keys(row) >= {"date", "count"}:
            return True
        field_map = _resolve_field_map(row)
        if "date" in field_map and ("count" in field_map or "speed" in field_map):
            return True
    first = matrix[0]
    cols = _header_keys(first)
    if _LEGACY_TEMPLATE_HEADERS.issubset(cols):
        return True
    field_map = _resolve_field_map(first)
    return "date" in field_map and ("count" in field_map or "speed" in field_map)


def manual_template_matrix_from_payload(filename: str, payload: bytes) -> list[list[str]] | None:
    ext = Path(str(filename or "")).suffix.lower()
    if ext == ".csv":
        try:
            text = payload.decode("utf-8-sig")
        except UnicodeDecodeError:
            return None
        return _read_csv_matrix(text)
    if ext in {".xlsx", ".xlsm"}:
        try:
            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(payload), read_only=True, data_only=True)
            ws = wb["Counts"] if "Counts" in wb.sheetnames else wb.active
            matrix = [
                [str(c if c is not None else "").strip() for c in row]
                for row in ws.iter_rows(values_only=True)
            ]
            wb.close()
            return matrix
        except Exception:
            return None
    return None


def _locate_manual_template_header(
    matrix: list[list[str]],
) -> tuple[int, dict[str, str], list[list[str]]] | None:
    for idx, row in enumerate(matrix):
        candidate = _resolve_field_map(row)
        if "date" in candidate and ("count" in candidate or "speed" in candidate):
            return idx, candidate, matrix[:idx]
    if not matrix:
        return None
    field_map = _resolve_field_map(matrix[0])
    if "date" in field_map and ("count" in field_map or "speed" in field_map):
        return 0, field_map, []
    return None


def _count_plottable_manual_template_rows(
    matrix: list[list[str]],
    header_idx: int,
    field_map: dict[str, str],
) -> int:
    data_rows = matrix[header_idx + 1 :] if header_idx else matrix[1:]
    header_cells = matrix[header_idx]
    total = 0

    def cell(row_map: dict[str, str], logical: str) -> str:
        src = field_map.get(logical)
        if not src:
            return ""
        return str(row_map.get(src) or "").strip()

    for raw in data_rows:
        if not any(str(v or "").strip() for v in raw):
            continue
        row_map = {
            header_cells[i]: raw[i] if i < len(raw) else ""
            for i in range(len(header_cells))
        }
        notes = cell(row_map, "notes")
        if notes.upper().startswith("EXAMPLE"):
            continue
        ts = _combine_date_time(cell(row_map, "date"), cell(row_map, "time"))
        count_val = _parse_decimal(cell(row_map, "count"))
        speed_val = _parse_decimal(cell(row_map, "speed"))
        value = count_val if count_val is not None else speed_val
        if ts is None or value is None:
            continue
        total += 1
    return total


def count_manual_template_plottable_rows(filename: str, payload: bytes) -> int | None:
    """Return plottable row count, or None when the file is not a universal manual template."""
    matrix = manual_template_matrix_from_payload(filename, payload)
    if not matrix or not _matrix_looks_like_manual_template(matrix):
        return None
    if not _is_universal_deliverable_count_template(filename, matrix):
        return None
    located = _locate_manual_template_header(matrix)
    if not located:
        return None
    header_idx, field_map, _preamble = located
    return _count_plottable_manual_template_rows(matrix, header_idx, field_map)


def empty_universal_manual_template_error(filename: str, payload: bytes) -> str | None:
    count = count_manual_template_plottable_rows(filename, payload)
    if count is None:
        return None
    if count < 1:
        return EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE
    return None


def looks_like_manual_template(payload: bytes, *, filename: str = "") -> bool:
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError:
        return False
    matrix = _read_csv_matrix(text)
    if not _matrix_looks_like_manual_template(matrix):
        return False
    return _is_universal_deliverable_count_template(filename, matrix)


def parse_manual_template_file(
    filename: str,
    payload: bytes,
    project_hint: str | None,
) -> ParsedDeliverable:
    matrix = manual_template_matrix_from_payload(filename, payload)
    if not matrix:
        raise ValueError("Manual template file is missing rows.")
    return _parse_manual_template_matrix(filename, matrix, project_hint)


def parse_manual_template_csv(
    filename: str,
    payload: bytes,
    project_hint: str | None,
) -> ParsedDeliverable:
    return parse_manual_template_file(filename, payload, project_hint)


def _parse_manual_template_matrix(
    filename: str,
    matrix: list[list[str]],
    project_hint: str | None,
) -> ParsedDeliverable:
    if not matrix:
        raise ValueError("Manual template CSV is missing rows.")

    located = _locate_manual_template_header(matrix)
    if not located:
        raise ValueError("Manual template CSV missing date and count (or speed) columns.")
    header_idx, field_map, preamble = located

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

    data_rows = matrix[header_idx + 1 :] if header_idx else matrix[1:]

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
        row_map = {
            matrix[header_idx][i]: raw[i] if i < len(raw) else ""
            for i in range(len(matrix[header_idx]))
        }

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
        raise ValueError(EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE)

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
