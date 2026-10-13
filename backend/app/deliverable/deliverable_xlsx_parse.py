"""Parse deliverable .xlsx / .xls / .xlsm workbooks into ParsedDeliverable."""

from __future__ import annotations

import io
import re
from collections import defaultdict
from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from app.bt.bt_parse import (
    LOCATION_MOVEMENT_COLUMNS,
    get_locations_list_project_base,
    get_project_base,
    parse_location_index,
    parse_locations_list_bytes,
)
from app.deliverable.deliverable_parse import (
    ParsedDeliverable,
    _interval_type_name,
    _movement_payload,
    _norm_study_date,
    _layout_direction_name,
    _SYNCHRO_MOVEMENTS,
)
from app.services.project_identity import parse_project_code

_MAX_APPENDIX_ROWS = 2000
_FHWA_RE = re.compile(r"^FHWA(\d{1,2})$", re.IGNORECASE)
_MOVEMENT_LIKE = re.compile(
    r"^[NSEW][BLTRU]{1,2}$|^[NSEW][BLTRU]$|^(NT|ST|ET|WT|NL|NR|SL|SR|EL|ER|WL|WR|NU|SU|EU|WU)$",
    re.IGNORECASE,
)
_CLASS_COL_RE = re.compile(r"^class\s*(\d{1,2})$", re.IGNORECASE)
_HASH_CLASS_RE = re.compile(r"^#\s*(\d{1,2})$", re.IGNORECASE)
_TMC_PERIOD_LABELS = frozenset({"AM", "NOON", "PM", "MD", "MIDNIGHT"})
_TMC_METADATA_LABELS = {
    "project id": "project_id",
    "date": "study_date",
    "location": "location",
    "control": "control",
    "city": "city",
    "ns/ew streets": "streets",
}
_TIME_ONLY_RE = re.compile(r"^\d{1,2}:\d{2}(:\d{2})?$")
_DIRECTION_LABELS = {
    "NORTHBOUND": "NB",
    "SOUTHBOUND": "SB",
    "EASTBOUND": "EB",
    "WESTBOUND": "WB",
    "NB": "NB",
    "SB": "SB",
    "EB": "EB",
    "WB": "WB",
}


def _clean_header(value: Any) -> str:
    return str(value or "").strip()


def _clean_upper(value: Any) -> str:
    return _clean_header(value).upper()


def _metadata_key(value: Any) -> str:
    return _clean_header(value).rstrip(":").strip().lower()


def _normalize_direction_label(value: Any) -> str | None:
    label = _clean_upper(value).strip(":")
    return _DIRECTION_LABELS.get(label)


def _serialize_cell(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.replace(microsecond=0).isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _coerce_datetime(value: Any) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=None) if value.tzinfo else value
    if isinstance(value, time):
        return datetime.combine(date.today(), value)
    if isinstance(value, date):
        return datetime.combine(value, time.min)
    if isinstance(value, (int, float)):
        try:
            from openpyxl.utils.datetime import from_excel

            dt = from_excel(value)
            if isinstance(dt, datetime):
                return dt.replace(tzinfo=None) if dt.tzinfo else dt
            if isinstance(dt, date):
                return datetime.combine(dt, time.min)
        except Exception:
            return None
    text = str(value).strip()
    if not text:
        return None
    for fmt in (
        "%d/%m/%Y %H:%M",
        "%d/%m/%Y",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%Y %H:%M",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%I:%M %p",
        "%I:%M:%S %p",
    ):
        try:
            parsed = datetime.strptime(text, fmt)
            if fmt in {"%I:%M %p", "%I:%M:%S %p"}:
                return parsed
            return parsed
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _int_count(value: Any) -> int:
    if value is None or value == "":
        return 0
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def _optional_count(value: Any) -> int | None:
    """Return None for blank cells; preserve explicit zero counts."""
    if value is None or value == "":
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _truncate_rows(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    if len(rows) <= _MAX_APPENDIX_ROWS:
        return rows, False
    return rows[:_MAX_APPENDIX_ROWS], True


def _workbook_row_schema(fields: dict[str, str]) -> dict[str, str]:
    return {
        "sheet": "Workbook sheet name",
        "source_row": "1-based Excel row number from the source sheet",
        **fields,
    }


def _deliv_type_from_filename(filename: str) -> str:
    lowered = filename.lower()
    if "speed" in lowered:
        return "ATR Speed"
    if any(token in lowered for token in ("bike", "ped", "scooter")):
        return "Bikes and Peds"
    if "class" in lowered:
        return "ATR Volume"
    if "volume" in lowered:
        return "ATR Volume"
    if "locations list" in lowered or "location list" in lowered:
        return "Turning Movement Count"
    if "synchro" in lowered:
        return "Synchro"
    if "traffix" in lowered:
        return "Traffix"
    if "parking" in lowered or re.search(r"\bpkg\b", lowered):
        return "Parking"
    if "drone" in lowered:
        return "Drone"
    if any(token in lowered for token in ("tmc", "turning", "intersection")):
        return "Turning Movement Count"
    # Unknown layout — let type label fall back to Other, not guess ATR.
    return "Other Final Deliverable"


def _project_code(filename: str, hint: str | None) -> str | None:
    return parse_project_code(hint or filename)


def _load_openpyxl(payload: bytes):
    from app.ingest.readers.excel_sheets import load_workbook_all_sheets

    return load_workbook_all_sheets(payload, data_only=True)


class _MatrixSheet:
    def __init__(self, rows: list[list[Any]]) -> None:
        self._rows = rows

    def iter_rows(self, values_only: bool = True):
        return (tuple(row) for row in self._rows)


class _MatrixWorkbook:
    def __init__(self, sheets: dict[str, list[list[Any]]]) -> None:
        self.sheetnames = list(sheets)
        self._sheets = {name: _MatrixSheet(rows) for name, rows in sheets.items()}

    def __getitem__(self, sheet_name: str) -> _MatrixSheet:
        return self._sheets[sheet_name]

    def close(self) -> None:
        return None


def _xlrd_cell_value(cell: Any, *, datemode: int) -> Any:
    import xlrd

    if cell.ctype in {xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK}:
        return None
    if cell.ctype == xlrd.XL_CELL_DATE:
        try:
            year, month, day, hour, minute, second = xlrd.xldate_as_tuple(cell.value, datemode)
        except Exception:
            return cell.value
        if year == 0 and month == 0 and day == 0:
            return time(hour, minute, second)
        return datetime(year, month, day, hour, minute, second)
    if cell.ctype == xlrd.XL_CELL_NUMBER and float(cell.value).is_integer():
        return int(cell.value)
    return cell.value


def _load_xlrd_as_matrix_workbook(payload: bytes) -> _MatrixWorkbook | None:
    try:
        import xlrd
    except Exception:
        return None
    try:
        wb = xlrd.open_workbook(file_contents=payload)
    except Exception:
        return None
    sheets: dict[str, list[list[Any]]] = {}
    for sheet in wb.sheets():
        matrix: list[list[Any]] = []
        for row_idx in range(sheet.nrows):
            matrix.append(
                [
                    _xlrd_cell_value(sheet.cell(row_idx, col_idx), datemode=wb.datemode)
                    for col_idx in range(sheet.ncols)
                ]
            )
        sheets[sheet.name] = matrix
    return _MatrixWorkbook(sheets)


def _sheet_matrix(ws) -> list[list[Any]]:
    return [list(row) for row in ws.iter_rows(values_only=True)]


def _combine_date_time(date_val: Any, time_val: Any) -> datetime | None:
    base = _coerce_datetime(date_val)
    if base is None:
        return None
    if time_val in (None, ""):
        return base
    parsed_time = _coerce_datetime(time_val)
    if parsed_time is None:
        text = str(time_val).strip()
        for fmt in ("%H:%M", "%H:%M:%S", "%I:%M %p", "%I:%M:%S %p"):
            try:
                parsed_time = datetime.strptime(text, fmt)
                break
            except ValueError:
                continue
    if parsed_time is None:
        return base
    return base.replace(
        hour=parsed_time.hour,
        minute=parsed_time.minute,
        second=parsed_time.second,
        microsecond=0,
    )


def _find_date_time_channel_header(
    rows: list[list[Any]],
) -> tuple[int, int, int, int, list[tuple[int, str]]] | None:
    """ALG vol/class export: Date | Time | Channel | Volume or Class 1..N."""
    for row_idx, row in enumerate(rows[:20]):
        headers = [_clean_header(cell) for cell in row]
        uppers = [h.upper() for h in headers]
        if "DATE" not in uppers or "TIME" not in uppers:
            continue
        date_col = uppers.index("DATE")
        time_col = uppers.index("TIME")
        if "CHANNEL" in uppers:
            channel_col = uppers.index("CHANNEL")
        elif len(headers) >= 3:
            channel_col = 2
        else:
            continue
        value_cols: list[tuple[int, str]] = []
        for col_idx, header in enumerate(headers):
            if not header:
                continue
            upper = header.upper()
            if upper == "VOLUME":
                value_cols.append((col_idx, "VOLUME"))
            class_match = _CLASS_COL_RE.match(header)
            if class_match:
                value_cols.append((col_idx, f"CLASS_{class_match.group(1)}"))
        if value_cols:
            return row_idx, date_col, time_col, channel_col, value_cols
    return None


def _parse_alg_channel_matrix(
    rows: list[list[Any]],
    *,
    filename: str,
    project_hint: str | None,
    sheet_name: str | None = None,
) -> ParsedDeliverable | None:
    header = _find_date_time_channel_header(rows)
    if not header:
        return None
    header_row_idx, date_col, time_col, channel_col, value_cols = header
    is_class = any(name.startswith("CLASS_") for _, name in value_cols)
    channel_totals: dict[str, int] = defaultdict(int)
    class_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None

    for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
        if not row or all(cell in (None, "") for cell in row):
            continue
        interval = _combine_date_time(
            row[date_col] if date_col < len(row) else None,
            row[time_col] if time_col < len(row) else None,
        )
        if interval and first_interval is None:
            first_interval = interval
        channel = _clean_header(row[channel_col] if channel_col < len(row) else "")
        values: dict[str, int] = {}
        row_total = 0
        for col_idx, label in value_cols:
            count = _int_count(row[col_idx] if col_idx < len(row) else None)
            if count is not None:
                values[label] = count
                row_total += count
                if label == "VOLUME" and channel:
                    channel_totals[f"CH_{channel}"] += count
                elif label.startswith("CLASS_"):
                    class_totals[label] += count
                    if channel:
                        channel_totals[f"CH_{channel}"] += count
        if interval is not None or values:
            interval_rows.append(
                {
                    "sheet": sheet_name,
                    "source_row": source_row,
                    "interval": _serialize_cell(interval),
                    "channel": channel or None,
                    "values": values,
                    "row_total": row_total,
                }
            )

    if not interval_rows:
        return None

    rows_out, truncated = _truncate_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name="ATR Volume" if is_class else _deliv_type_from_filename(filename),
        project_code=_project_code(filename, project_hint),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=15,
        bin_category="class" if is_class else None,
        direction_name=None,
        direction_json=_movement_payload(channel_totals) if channel_totals else {"class_totals": dict(class_totals)},
        parse_summary={
            "format": "xlsx_alg_channel_class" if is_class else "xlsx_alg_channel_volume",
            "sheet": sheet_name,
            "interval_type_name": _interval_type_name(15),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": _workbook_row_schema(
                {
                    "interval": "ISO timestamp for the interval start",
                    "channel": "Source channel number or label",
                    "values": "Volume or class count map from the row",
                    "row_total": "Sum of row count fields",
                }
            ),
            "class_totals": dict(sorted(class_totals.items())) if class_totals else None,
        },
    )


def _is_time_only_value(value: Any) -> bool:
    if isinstance(value, time):
        return True
    text = str(value or "").strip()
    return bool(_TIME_ONLY_RE.match(text))


def _extract_tmc_metadata(rows: list[list[Any]], *, max_rows: int = 30) -> dict[str, Any]:
    metadata: dict[str, Any] = {}
    for row in rows[:max_rows]:
        for col_idx, cell in enumerate(row):
            raw_label = _clean_header(cell)
            if not raw_label:
                continue
            label_key = raw_label.rstrip(":").lower().strip()
            if label_key not in _TMC_METADATA_LABELS:
                continue
            field = _TMC_METADATA_LABELS[label_key]
            for value_col in range(col_idx + 1, len(row)):
                value = row[value_col]
                if value not in (None, ""):
                    metadata[field] = _serialize_cell(value)
                    break
    return metadata


def _extract_adjacent_metadata(rows: list[list[Any]], *, max_rows: int = 20) -> dict[str, Any]:
    metadata: dict[str, Any] = {}
    for row in rows[:max_rows]:
        for col_idx, cell in enumerate(row):
            label = _metadata_key(cell)
            if not label:
                continue
            if col_idx + 1 >= len(row):
                continue
            value = row[col_idx + 1]
            if value in (None, ""):
                continue
            metadata[label] = _serialize_cell(value)
    return metadata


def _metadata_value(metadata: dict[str, Any], *labels: str) -> Any:
    for label in labels:
        value = metadata.get(label)
        if value not in (None, ""):
            return value
    return None


def _interval_minutes_from_metadata(value: Any, default: int = 15) -> int:
    text = _clean_header(value)
    match = re.search(r"\d+", text)
    if match:
        return int(match.group(0))
    return default


def _find_tmc_movement_header_rows(rows: list[list[Any]]) -> list[tuple[int, dict[str, int]]]:
    matches: list[tuple[int, dict[str, int]]] = []
    for row_idx, row in enumerate(rows):
        movement_cols: dict[str, int] = {}
        for col_idx, cell in enumerate(row):
            header = _clean_upper(cell)
            if header in LOCATION_MOVEMENT_COLUMNS or header == "TOTAL":
                movement_cols[header] = col_idx
        if len([code for code in movement_cols if code != "TOTAL"]) >= 8:
            matches.append((row_idx, movement_cols))
    return matches


def _period_label_above(rows: list[list[Any]], header_row_idx: int) -> str | None:
    for back in range(1, 6):
        row_idx = header_row_idx - back
        if row_idx < 0:
            break
        row = rows[row_idx]
        if not row:
            continue
        label = _clean_upper(row[0] if row else "")
        if label in _TMC_PERIOD_LABELS:
            return label
    return None


_TMC_APPROACH_LABELS = {
    "NORTHBOUND": "NB",
    "SOUTHBOUND": "SB",
    "EASTBOUND": "EB",
    "WESTBOUND": "WB",
}


def _tmc_known_approaches(rows: list[list[Any]], header_rows: list[tuple[int, dict[str, int]]]) -> tuple[str, ...]:
    """Read NB/SB/EB/WB from NORTHBOUND/SOUTHBOUND/... row above movement headers."""
    found: list[str] = []
    seen: set[str] = set()
    for header_row_idx, _ in header_rows:
        for back in range(1, 4):
            row_idx = header_row_idx - back
            if row_idx < 0:
                break
            row = rows[row_idx]
            if not row:
                continue
            for cell in row:
                label = _clean_upper(cell)
                code = _TMC_APPROACH_LABELS.get(label)
                if code and code not in seen:
                    seen.add(code)
                    found.append(code)
            if len(found) >= 4:
                break
        if len(found) >= 4:
            break
    order = ("NB", "SB", "EB", "WB")
    return tuple(code for code in order if code in seen)


def _parse_tmc_data_total(
    rows: list[list[Any]],
    *,
    filename: str,
    project_hint: str | None,
    sheet_name: str | None = None,
) -> ParsedDeliverable | None:
    """ALG TMC workbook layout: metadata block + AM/NOON/PM movement matrices."""
    header_rows = _find_tmc_movement_header_rows(rows)
    if not header_rows:
        return None

    known_approaches = _tmc_known_approaches(rows, header_rows)
    metadata = _extract_tmc_metadata(rows)
    study_date = _coerce_datetime(metadata.get("study_date"))
    project_id = str(metadata.get("project_id") or "").strip() or None
    project_code = parse_project_code(project_hint or project_id or filename)
    location_index = parse_location_index(project_id or filename)

    movement_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None
    periods_seen: list[str] = []

    for header_row_idx, movement_cols in header_rows:
        period = _period_label_above(rows, header_row_idx)
        if period and period not in periods_seen:
            periods_seen.append(period)

        for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
            if not row or all(cell in (None, "") for cell in row):
                continue
            first_cell = _clean_header(row[0] if row else "")
            first_upper = _clean_upper(first_cell)
            if first_upper.startswith("TOTAL VOLUMES"):
                break
            if first_upper in {"APPROACH %'S :", "PEAK HR :", "PEAK HR VOL :", "PEAK HR FACTOR :", "HEADERS"}:
                break
            if sum(1 for cell in row if _clean_upper(cell) in LOCATION_MOVEMENT_COLUMNS) >= 8:
                break

            time_val = row[0] if row else None
            if not _is_time_only_value(time_val):
                continue

            interval_dt = _combine_date_time(study_date, time_val) if study_date else _coerce_datetime(time_val)
            if interval_dt and first_interval is None:
                first_interval = interval_dt

            counts: dict[str, int] = {}
            for movement, col_idx in movement_cols.items():
                if movement == "TOTAL":
                    continue
                count = _int_count(row[col_idx] if col_idx < len(row) else None)
                if count is not None:
                    counts[movement] = count
                    movement_totals[movement] += count

            if interval_dt is not None or counts:
                interval_rows.append(
                    {
                        "sheet": sheet_name,
                        "source_row": source_row,
                        "period": period,
                        "interval": _serialize_cell(interval_dt or time_val),
                        "counts": counts,
                        "row_total": sum(counts.values()),
                    }
                )

    if not interval_rows:
        return None

    rows_out, truncated = _truncate_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name="Turning Movement Count",
        project_code=project_code,
        study_date=_norm_study_date(study_date or first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=15,
        bin_category="aggregate",
        bin_name="Total",
        direction_name=_layout_direction_name(movement_totals),
        location_index=location_index,
        direction_json=_movement_payload(
            movement_totals,
            known_approaches=known_approaches or None,
        ),
        parse_summary={
            "format": "xlsx_tmc_data_total",
            "sheet": sheet_name,
            "metadata": metadata,
            "approaches": list(known_approaches),
            "intersection_layout": _layout_direction_name(movement_totals),
            "periods": periods_seen,
            "location": metadata.get("location"),
            "control": metadata.get("control"),
            "interval_type_name": _interval_type_name(15),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": _workbook_row_schema(
                {
                    "period": "AM/NOON/PM/other period label when available",
                    "interval": "ISO timestamp or original interval value",
                    "counts": "Turning-movement count map",
                    "row_total": "Sum of row count fields",
                }
            ),
        },
    )


def _parse_generic_matrix(
    rows: list[list[Any]],
    *,
    filename: str,
    project_hint: str | None,
    sheet_name: str | None = None,
) -> ParsedDeliverable | None:
    """Last resort: treat first non-empty row as headers and capture tabular data."""
    header_row_idx = None
    headers: list[str] = []
    for row_idx, row in enumerate(rows[:30]):
        cells = [_clean_header(c) for c in row]
        non_empty = [c for c in cells if c]
        if len(non_empty) >= 2:
            header_row_idx = row_idx
            headers = [c or f"col_{i}" for i, c in enumerate(cells)]
            break
    if header_row_idx is None:
        return None

    data_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None
    for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
        if not row or all(cell in (None, "") for cell in row):
            continue
        cells = [_serialize_cell(row[i] if i < len(row) else None) for i in range(len(headers))]
        payload = {headers[i]: cells[i] for i in range(len(headers)) if headers[i]}
        if not any(v not in (None, "") for v in payload.values()):
            continue
        for key in ("TIME", "Date", "DATE", "Interval", "interval"):
            if key in payload or key.lower() in {h.lower() for h in headers}:
                match_key = next((h for h in headers if h.lower() == key.lower()), None)
                if match_key:
                    dt = _coerce_datetime(payload.get(match_key))
                    if dt and first_interval is None:
                        first_interval = dt
        data_rows.append(
            {
                "sheet": sheet_name,
                "source_row": source_row,
                "cells": cells,
                "values": payload,
            }
        )

    if not data_rows:
        return None

    rows_out, truncated = _truncate_rows(data_rows)
    return ParsedDeliverable(
        deliv_type_name=_deliv_type_from_filename(filename),
        project_code=_project_code(filename, project_hint),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        parse_summary={
            "format": "xlsx_generic",
            "sheet": sheet_name,
            "headers": [h for h in headers if h],
            "row_count": len(data_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": _workbook_row_schema(
                {
                    "cells": "Cell values in original column order",
                    "values": "Column-name to cell-value map from the detected header row",
                }
            ),
            "note": "Generic tabular capture; add a dedicated parser if this layout is common.",
        },
    )


def _project_label_from_sheet(rows: list[list[Any]]) -> str | None:
    for row in rows[:3]:
        cells = [_clean_header(c) for c in row if _clean_header(c)]
        for idx, cell in enumerate(cells):
            if cell.lower() in {"project id & loc", "project id", "project"} and idx + 1 < len(cells):
                return cells[idx + 1]
            if cell.lower().startswith("project id") and ":" in cell:
                return cell.split(":", 1)[1].strip()
        if len(cells) >= 2 and cells[0].lower().startswith("project"):
            return cells[1]
    return None


def _find_time_header(rows: list[list[Any]]) -> tuple[int, int, dict[str, int]] | None:
    for row_idx, row in enumerate(rows):
        headers = [_clean_upper(cell) for cell in row]
        if "TIME" not in headers:
            continue
        time_col = headers.index("TIME")
        movement_cols: dict[str, int] = {}
        for col_idx, header in enumerate(headers):
            if not header or header in {"TIME", "TOTAL"}:
                continue
            if _MOVEMENT_LIKE.match(header) or header in _SYNCHRO_MOVEMENTS:
                movement_cols[header] = col_idx
        if movement_cols:
            return row_idx, time_col, movement_cols
    return None


def _parse_totals_matrix(
    rows: list[list[Any]],
    *,
    filename: str,
    project_hint: str | None,
    sheet_name: str | None = None,
) -> ParsedDeliverable | None:
    header = _find_time_header(rows)
    if not header:
        return None
    header_row_idx, time_col, movement_cols = header
    movement_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None

    for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
        if not row or all(cell in (None, "") for cell in row):
            continue
        label = _clean_upper(row[time_col] if time_col < len(row) else "")
        if label == "TOTAL":
            break
        interval = _coerce_datetime(row[time_col] if time_col < len(row) else None)
        if interval and first_interval is None:
            first_interval = interval
        counts: dict[str, int] = {}
        for movement, col_idx in movement_cols.items():
            raw = row[col_idx] if col_idx < len(row) else None
            count = _int_count(raw)
            if count is not None:
                counts[movement] = count
                movement_totals[movement] += count
        if interval is not None or counts:
            interval_rows.append(
                {
                    "sheet": sheet_name,
                    "source_row": source_row,
                    "interval": _serialize_cell(interval),
                    "counts": counts,
                    "row_total": sum(counts.values()),
                }
            )

    if not movement_totals and not interval_rows:
        return None

    rows_out, truncated = _truncate_rows(interval_rows)
    project_label = _project_label_from_sheet(rows)
    return ParsedDeliverable(
        deliv_type_name=_deliv_type_from_filename(filename),
        project_code=_project_code(filename, project_hint or project_label),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=15,
        direction_name=_layout_direction_name(movement_totals),
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "xlsx_totals",
            "sheet": sheet_name,
            "project_label": project_label,
            "interval_type_name": _interval_type_name(15),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": _workbook_row_schema(
                {
                    "interval": "ISO timestamp for the interval start",
                    "counts": "Movement count map",
                    "row_total": "Sum of row count fields",
                }
            ),
        },
    )


def _find_synchro_header(rows: list[list[Any]]) -> tuple[int, dict[str, int]] | None:
    for row_idx, row in enumerate(rows):
        headers = [_clean_upper(cell) for cell in row]
        if "INTID" not in headers:
            continue
        col_map = {header: idx for idx, header in enumerate(headers) if header}
        movement_cols = {
            header: idx for header, idx in col_map.items() if header in _SYNCHRO_MOVEMENTS
        }
        if movement_cols:
            return row_idx, col_map
    return None


def _parse_synchro_matrix(
    rows: list[list[Any]],
    *,
    filename: str,
    project_hint: str | None,
    sheet_name: str | None = None,
) -> ParsedDeliverable | None:
    header = _find_synchro_header(rows)
    if not header:
        return None
    header_row_idx, col_map = header
    movement_cols = {code: idx for code, idx in col_map.items() if code in _SYNCHRO_MOVEMENTS}
    movement_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    intid_values: set[str] = set()
    first_interval: datetime | None = None

    date_col = col_map.get("DATE")
    time_col = col_map.get("TIME")
    intid_col = col_map.get("INTID")

    for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
        if not row or all(cell in (None, "") for cell in row):
            continue
        intid = _clean_header(row[intid_col] if intid_col is not None and intid_col < len(row) else "")
        if intid:
            intid_values.add(intid)
        date_text = _clean_header(row[date_col] if date_col is not None and date_col < len(row) else "")
        time_text = _clean_header(row[time_col] if time_col is not None and time_col < len(row) else "")
        interval = None
        if date_text and time_text:
            interval = _coerce_datetime(f"{date_text} {time_text}")
        elif date_text:
            interval = _coerce_datetime(date_text)
        if interval and first_interval is None:
            first_interval = interval
        counts: dict[str, int] = {}
        for movement, col_idx in movement_cols.items():
            count = _int_count(row[col_idx] if col_idx < len(row) else None)
            if count is not None:
                counts[movement] = count
                movement_totals[movement] += count
        if interval is not None or counts:
            row_payload = {
                "sheet": sheet_name,
                "source_row": source_row,
                "intid": intid or None,
                "interval": _serialize_cell(interval),
                "counts": counts,
                "row_total": sum(counts.values()),
            }
            interval_rows.append(row_payload)

    if not movement_totals and not intid_values:
        return None

    rows_out, truncated = _truncate_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name="Turning Movement Count",
        project_code=_project_code(filename, project_hint),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=15,
        direction_name=_layout_direction_name(movement_totals),
        location_index=next(iter(intid_values), None),
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "xlsx_synchro",
            "sheet": sheet_name,
            "intid_values": sorted(intid_values),
            "interval_type_name": _interval_type_name(15),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": _workbook_row_schema(
                {
                    "intid": "Intersection/location id from the source row",
                    "interval": "ISO timestamp for the interval start",
                    "counts": "Synchro movement count map",
                    "row_total": "Sum of row count fields",
                }
            ),
        },
    )


def _find_fhwa_header(rows: list[list[Any]]) -> tuple[int, int, list[str]] | None:
    for row_idx, row in enumerate(rows):
        headers = [_clean_header(cell) for cell in row]
        uppers = [h.upper() for h in headers]
        if "TIME" not in uppers:
            continue
        time_col = uppers.index("TIME")
        class_cols = [h for h in headers if h and _FHWA_RE.match(h.upper())]
        if class_cols:
            return row_idx, time_col, class_cols
    return None


def _class_primary_bin(class_totals: dict[str, int], *, default_category: str = "fhwa") -> tuple[str, str | None]:
    if not class_totals:
        return default_category, None
    top_class = max(class_totals.items(), key=lambda item: int(item[1] or 0))[0]
    upper = top_class.upper().replace("_", " ")
    match = re.fullmatch(r"FHWA\s*(\d{1,2})", upper)
    if match:
        return "fhwa", f"FHWA {int(match.group(1))}"
    match = re.fullmatch(r"CLASS\s*(\d{1,2})", upper)
    if match:
        return "class", f"Class {int(match.group(1))}"
    return default_category, top_class.replace("_", " ").title()


def _build_class_deliverable(
    *,
    filename: str,
    project_hint: str | None,
    format_name: str,
    interval_rows: list[dict[str, Any]],
    movement_totals: dict[str, int],
    class_totals: dict[str, int],
    first_interval: datetime | None,
    interval_minutes: int,
    sheets_parsed: list[str],
    metadata: dict[str, Any] | None = None,
    bin_category: str = "fhwa",
) -> ParsedDeliverable:
    rows_out, truncated = _truncate_rows(interval_rows)
    primary_bin_category, primary_bin_name = _class_primary_bin(
        class_totals,
        default_category=bin_category,
    )
    summary: dict[str, Any] = {
        "format": format_name,
        "sheets": sheets_parsed,
        "class_totals": dict(sorted(class_totals.items())),
        "interval_type_name": _interval_type_name(interval_minutes),
        "row_count": len(interval_rows),
        "rows": rows_out,
        "rows_truncated": truncated,
        "row_schema": _workbook_row_schema(
            {
                "movement": "Direction or movement represented by this row",
                "interval": "ISO timestamp for the interval start",
                "class_counts": "Vehicle class count map",
                "row_total": "Sum of row count fields",
            }
        ),
    }
    if metadata:
        summary["metadata"] = metadata
    return ParsedDeliverable(
        deliv_type_name="ATR Volume",
        project_code=_project_code(filename, project_hint),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=interval_minutes,
        bin_category=primary_bin_category,
        bin_name=primary_bin_name,
        direction_name=_layout_direction_name(movement_totals),
        direction_json=_movement_payload(movement_totals),
        parse_summary=summary,
    )


def _parse_fhwa_class_workbook(wb, *, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    movement_totals: dict[str, int] = defaultdict(int)
    class_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None
    sheets_parsed: list[str] = []

    for sheet_name in wb.sheetnames:
        if _clean_upper(sheet_name) == "TOTALS":
            continue
        ws = wb[sheet_name]
        rows = _sheet_matrix(ws)
        header = _find_fhwa_header(rows)
        if not header:
            continue
        header_row_idx, time_col, class_cols = header
        sheets_parsed.append(sheet_name)
        movement = _clean_upper(sheet_name)
        header_cells = [_clean_header(c) for c in rows[header_row_idx]]
        class_col_indices = {
            class_name: next(
                (idx for idx, cell in enumerate(header_cells) if cell.upper() == class_name.upper()),
                None,
            )
            for class_name in class_cols
        }

        for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
            if not row or all(cell in (None, "") for cell in row):
                continue
            label = _clean_upper(row[time_col] if time_col < len(row) else "")
            if label == "TOTAL":
                break
            interval = _coerce_datetime(row[time_col] if time_col < len(row) else None)
            if interval and first_interval is None:
                first_interval = interval
            class_counts: dict[str, int] = {}
            row_total = 0
            for class_name in class_cols:
                col_idx = class_col_indices.get(class_name)
                count = _optional_count(row[col_idx] if col_idx is not None and col_idx < len(row) else None)
                if count is not None:
                    class_counts[class_name.upper()] = count
                    class_totals[class_name.upper()] += count
                    row_total += count
            if not class_counts:
                continue
            movement_totals[movement] += row_total
            interval_rows.append(
                {
                    "sheet": sheet_name,
                    "source_row": source_row,
                    "movement": movement,
                    "interval": _serialize_cell(interval),
                    "class_counts": class_counts,
                    "row_total": row_total,
                }
            )

    if not sheets_parsed:
        return None

    return _build_class_deliverable(
        filename=filename,
        project_hint=project_hint,
        format_name="xlsx_class",
        interval_rows=interval_rows,
        movement_totals=movement_totals,
        class_totals=class_totals,
        first_interval=first_interval,
        interval_minutes=15,
        sheets_parsed=sheets_parsed,
        bin_category="fhwa",
    )


def _find_nds_class_blocks(rows: list[list[Any]]) -> tuple[int, list[tuple[str, dict[str, int]]]] | None:
    for row_idx, row in enumerate(rows[:15]):
        if row_idx + 1 >= len(rows):
            continue
        labels = [_clean_header(cell) for cell in row]
        class_row = rows[row_idx + 1]
        blocks: list[tuple[str, dict[str, int]]] = []
        for col_idx, label in enumerate(labels):
            direction = _normalize_direction_label(label)
            if not direction:
                continue
            class_cols: dict[str, int] = {}
            for class_col_idx in range(col_idx, len(class_row)):
                match = _HASH_CLASS_RE.match(_clean_header(class_row[class_col_idx]))
                if not match:
                    if class_cols:
                        break
                    continue
                class_cols[f"FHWA{int(match.group(1))}"] = class_col_idx
            if class_cols:
                blocks.append((direction, class_cols))
        if blocks:
            return row_idx, blocks
    return None


def _first_time_value(row: list[Any]) -> Any:
    for value in row[:3]:
        if _is_time_only_value(value):
            return value
    return None


def _parse_nds_class_workbook(wb, *, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    movement_totals: dict[str, int] = defaultdict(int)
    class_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None
    sheets_parsed: list[str] = []
    metadata_by_sheet: dict[str, dict[str, Any]] = {}

    for sheet_name in wb.sheetnames:
        rows = _sheet_matrix(wb[sheet_name])
        header = _find_nds_class_blocks(rows)
        if not header:
            continue
        _, class_blocks = header
        detail_start_idx = next(
            (
                idx
                for idx, row in enumerate(rows)
                if _clean_upper(row[0] if row else "") == "15-MINUTE BREAKDOWN"
            ),
            None,
        )
        if detail_start_idx is None:
            continue

        metadata = _extract_adjacent_metadata(rows)
        sheet_date = _coerce_datetime(_metadata_value(metadata, "date"))
        if metadata:
            metadata_by_sheet[sheet_name] = metadata
        sheets_parsed.append(sheet_name)

        for source_row, row in enumerate(rows[detail_start_idx:], start=detail_start_idx + 1):
            label = _clean_upper(row[1] if len(row) > 1 else "")
            if label in {"TOTALS", "% OF TOTALS"}:
                break
            time_val = _first_time_value(row)
            if time_val is None:
                continue
            interval = _combine_date_time(sheet_date, time_val) if sheet_date else _coerce_datetime(time_val)
            if interval and first_interval is None:
                first_interval = interval
            for movement, class_cols in class_blocks:
                class_counts: dict[str, int] = {}
                row_total = 0
                for class_name, col_idx in class_cols.items():
                    count = _optional_count(row[col_idx] if col_idx < len(row) else None)
                    if count is not None:
                        class_counts[class_name] = count
                        class_totals[class_name] += count
                        row_total += count
                if not class_counts:
                    continue
                movement_totals[movement] += row_total
                interval_rows.append(
                    {
                        "sheet": sheet_name,
                        "source_row": source_row,
                        "movement": movement,
                        "interval": _serialize_cell(interval),
                        "class_counts": class_counts,
                        "row_total": row_total,
                    }
                )

    if not sheets_parsed:
        return None

    return _build_class_deliverable(
        filename=filename,
        project_hint=project_hint,
        format_name="xlsx_nds_class",
        interval_rows=interval_rows,
        movement_totals=movement_totals,
        class_totals=class_totals,
        first_interval=first_interval,
        interval_minutes=15,
        sheets_parsed=sheets_parsed,
        metadata={"sheets": metadata_by_sheet} if metadata_by_sheet else None,
        bin_category="fhwa",
    )


def _parse_nyc_vehicle_class_workbook(wb, *, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    movement_totals: dict[str, int] = defaultdict(int)
    class_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None
    sheets_parsed: list[str] = []
    metadata_by_sheet: dict[str, dict[str, Any]] = {}
    interval_minutes = 15

    for sheet_name in wb.sheetnames:
        rows = _sheet_matrix(wb[sheet_name])

        header_idx = None
        date_col = time_col = None
        class_cols: list[tuple[int, str]] = []
        for row_idx, row in enumerate(rows):
            uppers = [_clean_upper(cell) for cell in row]
            if "DATE" not in uppers or "START TIME" not in uppers or "CLASS" not in uppers:
                continue
            if row_idx + 1 >= len(rows):
                continue
            date_col = uppers.index("DATE")
            time_col = uppers.index("START TIME")
            class_col = uppers.index("CLASS")
            class_cols = [
                (col_idx, _clean_header(value))
                for col_idx, value in enumerate(rows[row_idx + 1][class_col:], start=class_col)
                if _clean_header(value)
            ]
            if class_cols:
                header_idx = row_idx
                break

        if header_idx is None or date_col is None or time_col is None or not class_cols:
            continue

        # Preamble only — never scan the Date/Start Time/Class grid (would corrupt B7-style fields).
        metadata = _extract_adjacent_metadata(rows[:header_idx])
        if _clean_upper(_metadata_value(metadata, "count type")) != "VEHICLE CLASSIFICATION":
            continue

        direction = _normalize_direction_label(_metadata_value(metadata, "direction")) or _clean_upper(sheet_name)
        interval_minutes = _interval_minutes_from_metadata(
            _metadata_value(metadata, "interval (min)"),
            default=interval_minutes,
        )
        sheet_row_count = 0

        for source_row, row in enumerate(rows[header_idx + 2 :], start=header_idx + 3):
            if not row or all(cell in (None, "") for cell in row):
                continue
            interval = _combine_date_time(
                row[date_col] if date_col < len(row) else None,
                row[time_col] if time_col < len(row) else None,
            )
            if interval is None:
                continue
            if first_interval is None:
                first_interval = interval
            class_counts: dict[str, int] = {}
            row_total = 0
            for col_idx, class_name in class_cols:
                count = _optional_count(row[col_idx] if col_idx < len(row) else None)
                if count is not None:
                    class_counts[class_name] = count
                    class_totals[class_name] += count
                    row_total += count
            if not class_counts:
                continue
            movement_totals[direction] += row_total
            sheet_row_count += 1
            interval_rows.append(
                {
                    "sheet": sheet_name,
                    "source_row": source_row,
                    "movement": direction,
                    "direction": direction,
                    "interval": _serialize_cell(interval),
                    "class_counts": class_counts,
                    "row_total": row_total,
                }
            )

        if sheet_row_count <= 0:
            continue
        if metadata:
            metadata_by_sheet[sheet_name] = metadata
        sheets_parsed.append(sheet_name)

    if not sheets_parsed:
        return None

    return _build_class_deliverable(
        filename=filename,
        project_hint=project_hint,
        format_name="xlsx_nyc_vehicle_class",
        interval_rows=interval_rows,
        movement_totals=movement_totals,
        class_totals=class_totals,
        first_interval=first_interval,
        interval_minutes=interval_minutes,
        sheets_parsed=sheets_parsed,
        metadata={"sheets": metadata_by_sheet} if metadata_by_sheet else None,
        bin_category="class",
    )


def _masterlist_loc_id(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    text = str(value).strip()
    return text or None


def _masterlist_count(value: Any) -> int | None:
    """Return None for blank cells; preserve explicit zero counts."""
    if value is None:
        return None
    if isinstance(value, str) and not value.strip():
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _masterlist_time_from_header(value: Any) -> time | None:
    if isinstance(value, time):
        return value.replace(tzinfo=None) if value.tzinfo else value
    if isinstance(value, datetime):
        return value.time().replace(tzinfo=None) if value.tzinfo else value.time()
    num: float | None = None
    if isinstance(value, bool):
        num = None
    elif isinstance(value, (int, float)):
        num = float(value)
    else:
        text_num = str(value or "").strip()
        if text_num:
            try:
                num = float(text_num)
            except ValueError:
                num = None
    if num is not None and 0 <= num < 1:
        total_minutes = int(round(num * 24 * 60))
        return time(total_minutes // 60, total_minutes % 60)
    text = str(value or "").strip()
    if _TIME_ONLY_RE.match(text):
        parts = [int(part) for part in text.split(":")]
        if len(parts) == 2:
            return time(parts[0], parts[1])
        if len(parts) == 3:
            return time(parts[0], parts[1], parts[2])
    return None


def _masterlist_study_date(value: Any) -> date | None:
    parsed = _coerce_datetime(value)
    if parsed is None:
        return None
    return parsed.date()


def _masterlist_day_label(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, str):
        text = value.strip()
        return text or None
    parsed = _coerce_datetime(value)
    if parsed is None:
        return None
    return parsed.strftime("%a")


def _masterlist_movement(side: Any, direction: Any) -> str | None:
    side_text = _clean_upper(side)
    dir_text = _clean_upper(direction)
    if side_text and dir_text:
        return f"{side_text}{dir_text}"
    return dir_text or side_text or None


def _find_peds_masterlist_header(
    rows: list[list[Any]],
) -> tuple[int, dict[str, int], list[tuple[int, time]]] | None:
    for row_idx, row in enumerate(rows[:6]):
        labels: dict[str, int] = {}
        for col_idx, cell in enumerate(row):
            key = _clean_upper(cell)
            if key:
                labels[key] = col_idx
        if not {"ID", "SIDE", "DIR"}.issubset(labels):
            continue
        dir_col = labels["DIR"]
        time_cols: list[tuple[int, time]] = []
        for col_idx in range(dir_col + 1, len(row)):
            slot = _masterlist_time_from_header(row[col_idx])
            if slot is not None:
                time_cols.append((col_idx, slot))
        if time_cols:
            return row_idx, labels, time_cols
    return None


def _is_peds_masterlist_sheet(rows: list[list[Any]]) -> bool:
    header = _find_peds_masterlist_header(rows)
    if header is None:
        return False
    _, labels, _ = header
    mode_col = labels.get("MODE")
    if mode_col is None:
        return True
    for row in rows[header[0] + 1 : header[0] + 40]:
        if mode_col < len(row) and _clean_upper(row[mode_col]) == "PED":
            return True
    return True


def _parse_nyc_peds_masterlist_workbook(
    wb,
    *,
    filename: str,
    project_hint: str | None,
) -> ParsedDeliverable | None:
    interval_rows: list[dict[str, Any]] = []
    movement_totals: dict[str, int] = defaultdict(int)
    first_interval: datetime | None = None
    sheets_parsed: list[str] = []
    interval_minutes = 15

    for sheet_name in wb.sheetnames:
        rows = _sheet_matrix(wb[sheet_name])
        header = _find_peds_masterlist_header(rows)
        if header is None:
            continue
        header_idx, labels, time_cols = header
        if len(time_cols) >= 2:
            first_slot = time_cols[0][1]
            second_slot = time_cols[1][1]
            delta = (second_slot.hour * 60 + second_slot.minute) - (
                first_slot.hour * 60 + first_slot.minute
            )
            if delta > 0:
                interval_minutes = delta

        col = {
            "loc_id": labels["ID"],
            "boro": labels.get("BORO"),
            "on": labels.get("ON"),
            "from": labels.get("FROM"),
            "to": labels.get("TO"),
            "mode": labels.get("MODE"),
            "date": labels.get("DATE"),
            "day": labels.get("DAY"),
            "side": labels["SIDE"],
            "dir": labels["DIR"],
        }

        context: dict[str, Any] = {
            "loc_id": None,
            "boro": None,
            "on_street": None,
            "from_street": None,
            "to_street": None,
            "mode": None,
            "study_date": None,
            "day_label": None,
            "side": None,
        }
        sheet_row_count = 0

        def _cell(row: list[Any], key: str) -> Any:
            idx = col.get(key)
            if idx is None or idx >= len(row):
                return None
            return row[idx]

        for source_row, row in enumerate(rows[header_idx + 1 :], start=header_idx + 2):
            if not row:
                continue

            loc_id = _masterlist_loc_id(_cell(row, "loc_id"))
            if loc_id:
                context["loc_id"] = loc_id
            for field, key in (
                ("boro", "boro"),
                ("on_street", "on"),
                ("from_street", "from"),
                ("to_street", "to"),
                ("mode", "mode"),
            ):
                value = _cell(row, key)
                if value not in (None, ""):
                    context[field] = _clean_header(value)

            study_date = _masterlist_study_date(_cell(row, "date")) or context["study_date"]
            if study_date is not None:
                context["study_date"] = study_date

            day_value = _cell(row, "day")
            day_label = _masterlist_day_label(day_value)
            if day_label and not day_label.isdigit():
                context["day_label"] = day_label
            elif day_value in (None, ""):
                day_label = context.get("day_label")

            side_raw = _cell(row, "side")
            side = _clean_upper(side_raw) if side_raw not in (None, "") else ""
            if side:
                context["side"] = side
            else:
                side = context.get("side") or ""

            direction = _clean_upper(_cell(row, "dir"))
            movement = _masterlist_movement(side, direction)
            if not movement or context["study_date"] is None:
                continue

            row_emitted = False
            for time_col, slot_time in time_cols:
                count = _masterlist_count(row[time_col] if time_col < len(row) else None)
                if count is None:
                    continue
                interval = datetime.combine(context["study_date"], slot_time)
                if first_interval is None:
                    first_interval = interval
                movement_totals[movement] += count
                sheet_row_count += 1
                row_emitted = True
                interval_rows.append(
                    {
                        "sheet": sheet_name,
                        "source_row": source_row,
                        "loc_id": context.get("loc_id"),
                        "borough": context.get("boro"),
                        "on_street": context.get("on_street"),
                        "from_street": context.get("from_street"),
                        "to_street": context.get("to_street"),
                        "mode": context.get("mode"),
                        "day_label": day_label,
                        "side": side or None,
                        "movement": movement,
                        "direction": direction or None,
                        "interval": _serialize_cell(interval),
                        "count": count,
                        "metric_name": "Pedestrian Count",
                        "class_code": "BT-PEDS",
                    }
                )
            if row_emitted and day_value in (None, "") and not day_label:
                pass

        if sheet_row_count > 0:
            sheets_parsed.append(sheet_name)

    if not interval_rows:
        return None

    rows_out, truncated = _truncate_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name="Bikes and Peds",
        project_code=_project_code(filename, project_hint),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=interval_minutes,
        direction_name=_layout_direction_name(movement_totals),
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "xlsx_nyc_peds_masterlist",
            "sheets": sheets_parsed,
            "interval_type_name": _interval_type_name(interval_minutes),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "movement_totals": dict(sorted(movement_totals.items())),
            "row_schema": _workbook_row_schema(
                {
                    "loc_id": "Masterlist location id",
                    "movement": "Side + direction code (e.g. NWB)",
                    "direction": "Travel direction from the DIR column",
                    "interval": "ISO timestamp for the 15-minute start time",
                    "count": "Pedestrian count (null cells are omitted; zero is kept)",
                }
            ),
        },
    )


def _parse_class_workbook(wb, *, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    for parser in (_parse_fhwa_class_workbook, _parse_nds_class_workbook, _parse_nyc_vehicle_class_workbook):
        parsed = parser(wb, filename=filename, project_hint=project_hint)
        if parsed:
            return parsed
    return None


def _is_speed_sheet(rows: list[list[Any]]) -> bool:
    for row in rows[:5]:
        joined = " ".join(_clean_header(c).lower() for c in row if _clean_header(c))
        if all(token in joined for token in ("entry time", "exit time", "speed")):
            return True
    return False


def _parse_speed_sheet(
    rows: list[list[Any]],
    *,
    filename: str,
    project_hint: str | None,
    sheet_name: str | None = None,
) -> ParsedDeliverable | None:
    header_row_idx = None
    col_map: dict[str, int] = {}
    for row_idx, row in enumerate(rows[:8]):
        headers = [_clean_header(cell) for cell in row]
        lowered = [h.lower().strip() for h in headers]
        if not any("speed" == h for h in lowered):
            continue
        col_map = {lowered[i]: i for i in range(len(lowered)) if lowered[i]}
        if {"entry time", "exit time", "speed"}.issubset(col_map):
            header_row_idx = row_idx
            break
    if header_row_idx is None:
        return None

    speed_bins: dict[str, int] = defaultdict(int)
    trajectory_rows: list[dict[str, Any]] = []
    first_interval: datetime | None = None

    for source_row, row in enumerate(rows[header_row_idx + 1 :], start=header_row_idx + 2):
        if not row or all(cell in (None, "") for cell in row):
            continue
        entry_time = _coerce_datetime(row[col_map["entry time"]] if col_map["entry time"] < len(row) else None)
        speed_val = row[col_map["speed"]] if col_map["speed"] < len(row) else None
        if entry_time and first_interval is None:
            first_interval = entry_time
        speed_num: float | None
        try:
            speed_num = float(speed_val) if speed_val not in (None, "") else None
        except (TypeError, ValueError):
            speed_num = None
        if speed_num is not None:
            bucket = f"{int(speed_num)} mph"
            speed_bins[bucket] += 1
        trajectory_rows.append(
            {
                "sheet": sheet_name,
                "source_row": source_row,
                "object_class": _serialize_cell(row[col_map.get("object class", 0)] if "object class" in col_map else None),
                "entry": _serialize_cell(row[col_map.get("entry", 1)] if "entry" in col_map else None),
                "exit": _serialize_cell(row[col_map.get("exit", 2)] if "exit" in col_map else None),
                "lane": _serialize_cell(row[col_map.get("lane", 3)] if "lane" in col_map else None),
                "entry_time": _serialize_cell(entry_time),
                "exit_time": _serialize_cell(
                    _coerce_datetime(row[col_map["exit time"]] if col_map["exit time"] < len(row) else None)
                ),
                "speed": _serialize_cell(speed_num),
            }
        )

    if not trajectory_rows:
        return None

    rows_out, truncated = _truncate_rows(trajectory_rows)
    return ParsedDeliverable(
        deliv_type_name="ATR Speed",
        project_code=_project_code(filename, project_hint),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=15,
        bin_category="speed",
        direction_json={
            "speed_bins": [{"bin": name, "count": count} for name, count in sorted(speed_bins.items())],
            "trajectory_count": len(trajectory_rows),
        },
        parse_summary={
            "format": "xlsx_speed",
            "sheet": sheet_name,
            "interval_type_name": _interval_type_name(15),
            "row_count": len(trajectory_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": _workbook_row_schema(
                {
                    "object_class": "Object/vehicle class from the source row",
                    "entry": "Entry label from the source row",
                    "exit": "Exit label from the source row",
                    "lane": "Lane value from the source row",
                    "entry_time": "ISO timestamp for entry time",
                    "exit_time": "ISO timestamp for exit time",
                    "speed": "Observed speed value",
                }
            ),
        },
    )


def _parse_locations_list(
    payload: bytes,
    filename: str,
    project_hint: str | None,
) -> ParsedDeliverable | None:
    project_base = get_project_base(project_hint or "") or get_locations_list_project_base(filename)
    if not project_base:
        project_base = parse_project_code(project_hint or filename) or ""
    if not project_base:
        return None
    try:
        location_rows = parse_locations_list_bytes(payload, filename, project_base)
    except Exception:
        return None
    if not location_rows:
        return None

    movement_totals: dict[str, int] = defaultdict(int)
    appendix_locations: list[dict[str, Any]] = []
    first_date: datetime | None = None

    for row in location_rows:
        movements = row.get("movements") or {}
        for code, count in movements.items():
            movement_totals[str(code).upper()] += _int_count(count)
        date_text = str(row.get("date") or "").strip()
        study_dt = _coerce_datetime(date_text) if date_text else None
        if study_dt and first_date is None:
            first_date = study_dt
        appendix_locations.append(
            {
                "location_number": row.get("location_number"),
                "project_id": row.get("project_id"),
                "location": row.get("location"),
                "city": row.get("city"),
                "control": row.get("control"),
                "date": row.get("date"),
                "movements": movements,
            }
        )

    rows_out, truncated = _truncate_rows(appendix_locations)
    return ParsedDeliverable(
        deliv_type_name="Turning Movement Count",
        project_code=_project_code(filename, project_hint) or project_base,
        study_date=_norm_study_date(first_date),
        interval=_norm_study_date(first_date),
        location_index=str(location_rows[0].get("location_number") or "") or None,
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "xlsx_locations_list",
            "location_count": len(location_rows),
            "interval_type_name": _interval_type_name(15),
            "row_count": len(appendix_locations),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": {
                "location_number": "Location index from the source workbook",
                "project_id": "Project/location id from the source workbook",
                "location": "Location description",
                "city": "City from the source workbook",
                "control": "Control type from the source workbook",
                "date": "Study date from the source workbook",
                "movements": "Movement count map",
            },
        },
    )


def _merge_parsed_deliverables(
    parts: list[ParsedDeliverable],
    *,
    sheets: list[str],
) -> ParsedDeliverable | None:
    """Combine same-format sheet parses so every worksheet contributes rows."""
    if not parts:
        return None
    if len(parts) == 1:
        only = parts[0]
        summary = dict(only.parse_summary or {})
        if sheets:
            summary.setdefault("sheet", sheets[0])
            summary["sheets"] = sheets
        only.parse_summary = summary
        return only

    base = parts[0]
    all_rows: list[dict[str, Any]] = []
    for part in parts:
        for row in (part.parse_summary or {}).get("rows") or []:
            if isinstance(row, dict):
                all_rows.append(row)

    rows_out, truncated = _truncate_rows(all_rows)
    summary = dict(base.parse_summary or {})
    summary["rows"] = rows_out
    summary["row_count"] = len(all_rows)
    summary["rows_truncated"] = truncated or bool(summary.get("rows_truncated"))
    summary["sheets"] = sheets
    if len(sheets) == 1:
        summary["sheet"] = sheets[0]
    elif "sheet" in summary and len(sheets) > 1:
        # Multi-sheet: keep per-row sheet; drop misleading single-sheet summary key
        summary.pop("sheet", None)

    return ParsedDeliverable(
        deliv_type_name=base.deliv_type_name,
        project_code=base.project_code,
        study_date=base.study_date,
        interval=base.interval,
        interval_minutes=base.interval_minutes,
        bin_category=base.bin_category,
        direction_name=base.direction_name,
        direction_json=base.direction_json,
        location_index=base.location_index,
        parse_summary=summary,
    )


def _is_mph_sheet_name(name: str | None) -> bool:
    text = _clean_upper(name)
    return text == "MPH" or text.startswith("MPH")


def _matrix_has_mph_input(rows: list[list[Any]]) -> bool:
    """True when an MPH tab has Lane + Speed Input Data headers (raw vehicle table)."""
    for row in rows[:40]:
        headers = [_clean_upper(c) for c in (row or [])[:12]]
        headers = [re.sub(r"_\d+$", "", h) for h in headers if h]
        if "LANE" in headers and "SPEED" in headers:
            return True
    return False


def _workbook_mph_input_sheetnames(wb) -> list[str]:
    names: list[str] = []
    for sheet_name in list(getattr(wb, "sheetnames", []) or []):
        if not _is_mph_sheet_name(sheet_name):
            continue
        if _matrix_has_mph_input(_sheet_matrix(wb[sheet_name])):
            names.append(sheet_name)
    return names


def _try_parse_workbook(wb, *, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    # When MPH Input Data exists it is the raw source — do not merge derived sheets.
    mph_sheets = _workbook_mph_input_sheetnames(wb)
    sheetnames = mph_sheets if mph_sheets else list(wb.sheetnames)

    # 1) Speed sheets — merge every matching sheet
    speed_parts: list[ParsedDeliverable] = []
    speed_sheets: list[str] = []
    for sheet_name in sheetnames:
        rows = _sheet_matrix(wb[sheet_name])
        if _is_speed_sheet(rows):
            parsed = _parse_speed_sheet(rows, filename=filename, project_hint=project_hint, sheet_name=sheet_name)
            if parsed:
                speed_parts.append(parsed)
                speed_sheets.append(sheet_name)
    if speed_parts:
        return _merge_parsed_deliverables(speed_parts, sheets=speed_sheets)

    # MPH Input Data is handled by nds_adt_speed in the ingest pipeline; legacy speed
    # parser only understands entry/exit trajectory layouts. Stop here so derived
    # SPD/VOL/CLS/class tabs are not plotted when MPH is present.
    if mph_sheets:
        return None

    parsed_masterlist = _parse_nyc_peds_masterlist_workbook(
        wb, filename=filename, project_hint=project_hint
    )
    if parsed_masterlist:
        return parsed_masterlist

    # 2) Class workbook (movement tabs with FHWA columns) — already multi-sheet
    parsed_class = _parse_class_workbook(wb, filename=filename, project_hint=project_hint)
    if parsed_class:
        return parsed_class

    # 3) ALG TMC Data - Total sheets
    sheet_order_tmc = []
    for candidate in ("Data - Total", "Data"):
        if candidate in sheetnames:
            sheet_order_tmc.append(candidate)
    sheet_order_tmc.extend(name for name in sheetnames if name not in sheet_order_tmc)
    tmc_parts: list[ParsedDeliverable] = []
    tmc_sheets: list[str] = []
    for sheet_name in sheet_order_tmc:
        rows = _sheet_matrix(wb[sheet_name])
        parsed = _parse_tmc_data_total(
            rows, filename=filename, project_hint=project_hint, sheet_name=sheet_name
        )
        if parsed:
            tmc_parts.append(parsed)
            tmc_sheets.append(sheet_name)
    if tmc_parts:
        return _merge_parsed_deliverables(tmc_parts, sheets=tmc_sheets)

    # 4) ALG Date/Time/Channel/Volume|Class sheets — merge all matching
    alg_parts: list[ParsedDeliverable] = []
    alg_sheets: list[str] = []
    for sheet_name in sheetnames:
        rows = _sheet_matrix(wb[sheet_name])
        parsed = _parse_alg_channel_matrix(
            rows, filename=filename, project_hint=project_hint, sheet_name=sheet_name
        )
        if parsed:
            alg_parts.append(parsed)
            alg_sheets.append(sheet_name)
    if alg_parts:
        return _merge_parsed_deliverables(alg_parts, sheets=alg_sheets)

    # 5) Totals / Synchro on named or first sheets — merge all matching of same family
    sheet_order = []
    for candidate in ("Totals", "Sheet1", "Traffic Data", "Data"):
        if candidate in sheetnames:
            sheet_order.append(candidate)
    sheet_order.extend(name for name in sheetnames if name not in sheet_order)

    synchro_parts: list[ParsedDeliverable] = []
    synchro_sheets: list[str] = []
    totals_parts: list[ParsedDeliverable] = []
    totals_sheets: list[str] = []
    for sheet_name in sheet_order:
        rows = _sheet_matrix(wb[sheet_name])
        parsed = _parse_synchro_matrix(rows, filename=filename, project_hint=project_hint, sheet_name=sheet_name)
        if parsed:
            synchro_parts.append(parsed)
            synchro_sheets.append(sheet_name)
            continue
        parsed = _parse_totals_matrix(rows, filename=filename, project_hint=project_hint, sheet_name=sheet_name)
        if parsed:
            totals_parts.append(parsed)
            totals_sheets.append(sheet_name)
    if synchro_parts:
        return _merge_parsed_deliverables(synchro_parts, sheets=synchro_sheets)
    if totals_parts:
        return _merge_parsed_deliverables(totals_parts, sheets=totals_sheets)

    # 6) Generic tabular capture — merge every sheet with parseable data
    generic_parts: list[ParsedDeliverable] = []
    generic_sheets: list[str] = []
    for sheet_name in sheetnames:
        rows = _sheet_matrix(wb[sheet_name])
        parsed = _parse_generic_matrix(rows, filename=filename, project_hint=project_hint, sheet_name=sheet_name)
        if parsed:
            generic_parts.append(parsed)
            generic_sheets.append(sheet_name)
    if generic_parts:
        return _merge_parsed_deliverables(generic_parts, sheets=generic_sheets)

    return None


def parse_deliverable_xlsx(
    *,
    filename: str,
    payload: bytes,
    project_code_hint: str | None = None,
) -> ParsedDeliverable | None:
    ext = Path(filename).suffix.lower()
    hint = (project_code_hint or "").strip() or None

    if ext == ".xls":
        wb = _load_xlrd_as_matrix_workbook(payload)
        if wb:
            parsed = _try_parse_workbook(wb, filename=filename, project_hint=hint)
            if parsed:
                return parsed

    elif ext in {".xlsx", ".xlsm"}:
        try:
            wb = _load_openpyxl(payload)
        except Exception:
            wb = None
        if wb is not None:
            try:
                parsed = _try_parse_workbook(wb, filename=filename, project_hint=hint)
                if parsed:
                    return parsed
            finally:
                wb.close()

    if ext in {".xls", ".xlsx", ".xlsm"}:
        loc = _parse_locations_list(payload, filename, hint)
        if loc:
            return loc

    if ext == ".xls":
        from app.deliverable.deliverable_generic_parse import try_generic_capture

        return try_generic_capture(filename=filename, payload=payload, project_code_hint=hint)

    return None
