"""
ALG-Middleware-Suite parity helpers for CSV → tbl_job_trans and Locations List parsing.

Logic is ported from:
  - raw-middleware/backend/app/services/csv_ingest.py
  - raw-middleware/backend/app/services/job_trans_store.py (insert_csv_transactions)
  - raw-middleware/backend/app/processors/tmc_coversheet_parser.py
"""
from __future__ import annotations

import csv
import io
import json
import re
from datetime import date, datetime
from pathlib import Path
from typing import Any

# ── job_trans_store.py ────────────────────────────────────────────────────────

_JOB_TRANS_COLUMN_PAYLOAD_KEYS = {
    "loc_id",
    "zone_id",
    "proj_id",
    "source_type",
    "zone_index",
    "trajectory_index",
    "sequence_index",
    "start_frame",
    "end_frame",
    "entry_name",
    "exit_name",
    "types",
    "speed",
    "lane",
    "lane_idx",
    "track_points_count",
    "wheel_records_count",
    "confidence_values",
    "confs",
    "interval_start",
    "movement",
    "count_value",
}

BIKES_MOVEMENT_TO_ENTRY_EXIT = {
    "NT": {"entry_name": "1", "exit_name": "N"},
    "ST": {"entry_name": "2", "exit_name": "S"},
    "ET": {"entry_name": "3", "exit_name": "E"},
    "WT": {"entry_name": "4", "exit_name": "W"},
    "NL": {"entry_name": "S", "exit_name": "W"},
    "NR": {"entry_name": "S", "exit_name": "E"},
    "SL": {"entry_name": "N", "exit_name": "E"},
    "SR": {"entry_name": "N", "exit_name": "W"},
    "EL": {"entry_name": "W", "exit_name": "N"},
    "ER": {"entry_name": "W", "exit_name": "S"},
    "WL": {"entry_name": "E", "exit_name": "S"},
    "WR": {"entry_name": "E", "exit_name": "N"},
}

_DIM_PAYLOAD_RESERVED = {
    "source",
    "capture_date",
    "file_name",
    "parsing_method",
    "parse_date",
    "proj_id",
    "trans_id",
    "parent_trans_id",
    "trans_type",
}

# ── csv_ingest.py ─────────────────────────────────────────────────────────────

CSV_HEADER_KEYS = {
    "unit type:": "unit_type",
    "serial number:": "serial_number",
    "id:": "device_id",
    "location:": "location_code",
    "comments:": "comments",
    "measurements:": "measurements",
    "start date:": "start_date",
    "start time:": "start_time",
    "title:": "title",
}

from app.services.csv_movement_columns import BIKE_MOVEMENT_COLUMNS, PEDS_MOVEMENT_COLUMNS


def clean_payload(payload: dict | None, duplicate_keys: set[str]) -> dict | None:
    if not isinstance(payload, dict):
        return payload
    cleaned = {key: value for key, value in payload.items() if key not in duplicate_keys}
    return cleaned or None


def clean_dim_payload(payload: dict | None) -> dict | None:
    return clean_payload(payload, _DIM_PAYLOAD_RESERVED)


def clean_job_payload(payload: dict | None) -> dict | None:
    return clean_payload(payload, _JOB_TRANS_COLUMN_PAYLOAD_KEYS)


def type_values(row: dict) -> list[str]:
    return [str(value or "").strip().upper() for value in (row.get("types") or [])]


def is_bikes_row(row: dict) -> bool:
    return any(t in type_values(row) for t in ("BIKES", "BT-BIKES", "BIKE"))


def bike_entry_exit_from_movement(movement: str | None) -> dict[str, str] | None:
    movement = str(movement or "").strip().upper()
    return BIKES_MOVEMENT_TO_ENTRY_EXIT.get(movement)


def prepare_csv_row_for_insert(row: dict) -> dict:
    """Apply insert_csv_transactions entry/exit rules (bikes TRJ mapping)."""
    movement = str(row.get("movement") or "").strip().upper()
    entry_name = row.get("entry_name")
    exit_name = row.get("exit_name")
    if is_bikes_row(row):
        bike_mapping = bike_entry_exit_from_movement(movement)
        if bike_mapping:
            entry_name = bike_mapping["entry_name"]
            exit_name = bike_mapping["exit_name"]
    out = dict(row)
    out["movement"] = movement
    out["entry_name"] = entry_name
    out["exit_name"] = exit_name
    out["payload"] = clean_job_payload(row.get("payload"))
    return out


def build_dim_csv_payload(
    *,
    header_meta: dict,
    interval_count: int,
    object_name: str,
    project_code: str | None,
) -> dict:
    """Match job_trans_store.create_dim_job_trans + csv_ingest.ingest_csv_file payload."""
    merged = clean_dim_payload(
        {
            "header": header_meta,
            "interval_count": interval_count,
        }
    ) or {}
    merged["status"] = "downloaded"
    merged["object_name"] = object_name
    if project_code:
        merged["project_code"] = project_code
        merged["project_name"] = project_code
    return merged


def floor_to_15_min(dt: datetime) -> datetime:
    return dt.replace(minute=(dt.minute // 15) * 15, second=0, microsecond=0)


def parse_interval_start(value: str) -> datetime | None:
    value = (value or "").strip()
    for fmt in (
        "%m/%d/%Y %H:%M",
        "%m/%d/%Y %I:%M %p",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
    ):
        try:
            return floor_to_15_min(datetime.strptime(value, fmt))
        except ValueError:
            continue
    return None


def parse_int(value: str) -> int:
    try:
        return int(float((value or "0").strip() or "0"))
    except ValueError:
        return 0


def movement_entry_exit(movement: str) -> tuple[str | None, str | None]:
    movement = (movement or "").strip().upper()
    match = re.fullmatch(r"([NSEW]2?)([LTRU])\d*", movement)
    if match:
        return match.group(1), match.group(2)
    if len(movement) != 2:
        return None, None
    return movement[0], movement[1]


def infer_vehicle_types(
    filename: str,
    header_meta: dict,
    *,
    object_name: str = "",
) -> list[str]:
    """ALG csv_ingest._infer_vehicle_types — folder/filename/header → default BT code."""
    folder = manual_count_folder_from_object_name(object_name or filename)
    if folder:
        folder_code = csv_type_code_for_folder(folder)
        if folder_code:
            return [folder_code]

    hint_parts = [
        Path(filename).stem if filename else "",
        str(header_meta.get("title") or ""),
        str(header_meta.get("comments") or ""),
        str(header_meta.get("location_code") or ""),
    ]
    hint = " ".join(hint_parts).lower()

    if any(token in hint for token in ("bike", "bikes", "bicycle", "cycl")):
        return ["BT-BIKES"]
    if any(token in hint for token in ("ped", "peds", "pedestrian")):
        return ["BT-PEDS"]
    if re.search(r"\bttst\b", hint):
        return ["BT-TTST"]
    if any(token in hint for token in ("bus", "buses")):
        return ["BT-BUSES"]
    if any(token in hint for token in ("dual", "duals")):
        return ["BT-DUALS"]
    if re.search(r"\bht\b", hint) or any(token in hint for token in ("heavy", "truck", "trucks")):
        return ["BT-TRUCKS"]
    return ["BT-CARS"]


def csv_count_type(movement: str, vehicle_types: list[str]) -> list[str] | None:
    """
    ALG csv_ingest._csv_count_type: TMC movement columns share NL/NT/… with bikes;
    use folder-inferred vehicle_types, not hardcoded BT-BIKES.
    """
    movement = (movement or "").strip().upper()
    if movement in PEDS_MOVEMENT_COLUMNS:
        return ["BT-PEDS"]
    if movement in BIKE_MOVEMENT_COLUMNS:
        return list(vehicle_types)
    return None


# Manual-count CSV subfolder → canonical BT type (ALG vehicle_type_store._CSV_BT_SEED).
MANUAL_COUNT_FOLDER_BT: dict[str, str] = {
    "CARS": "BT-CARS",
    "BIKES": "BT-BIKES",
    "PEDS": "BT-PEDS",
    "BUSES": "BT-BUSES",
    "DUALS": "BT-DUALS",
    "TRUCKS": "BT-TRUCKS",
    "TTST": "BT-TTST",
}

_MANUAL_COUNT_FOLDER_ALIASES = {
    "CARS": "CARS",
    "BIKES": "BIKES",
    "BIKE": "BIKES",
    "PEDS": "PEDS",
    "PED": "PEDS",
    "PEDESTRIANS": "PEDS",
    "TRUCKS": "TRUCKS",
    "TRUCK": "TRUCKS",
    "HT": "TRUCKS",
    "BUSES": "BUSES",
    "BUS": "BUSES",
    "DUALS": "DUALS",
    "DUAL": "DUALS",
    "TTST": "TTST",
}


def csv_type_code_for_folder(folder: str | None) -> str | None:
    if not folder:
        return None
    key = _MANUAL_COUNT_FOLDER_ALIASES.get(str(folder).strip().upper(), str(folder).strip().upper())
    return MANUAL_COUNT_FOLDER_BT.get(key)


def manual_count_folder_from_object_name(object_name: str) -> str | None:
    parts = [p.upper() for p in Path(object_name.replace("\\", "/")).parts]
    for idx, part in enumerate(parts):
        if part in ("CSV", "MANUAL-COUNTS") and idx + 1 < len(parts):
            candidate = _MANUAL_COUNT_FOLDER_ALIASES.get(parts[idx + 1].upper())
            if candidate:
                return candidate
    for part in reversed(parts[:-1]):
        candidate = _MANUAL_COUNT_FOLDER_ALIASES.get(part)
        if candidate:
            return candidate
    return None


def apply_manual_count_folder_types(rows: list[dict], object_name: str) -> list[dict]:
    folder = manual_count_folder_from_object_name(object_name)
    if not folder:
        return rows
    type_code = csv_type_code_for_folder(folder)
    if not type_code:
        return rows
    out: list[dict] = []
    for row in rows:
        if row.get("types") is not None:
            updated = dict(row)
            if not updated.get("manual_count_folder"):
                updated["manual_count_folder"] = folder
            out.append(updated)
            continue
        updated = dict(row)
        updated["types"] = [type_code]
        updated["manual_count_folder"] = folder
        payload = dict(updated.get("payload") or {})
        payload["count_type"] = type_code
        payload["manual_count_folder"] = folder
        updated["payload"] = payload
        out.append(updated)
    return out


def parse_csv_header_from_bytes(file_bytes: bytes) -> dict:
    out: dict = {}
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    for row in reader:
        if not row:
            continue
        key = (row[0] or "").strip().lower()
        if key == "time":
            break
        mapped = CSV_HEADER_KEYS.get(key)
        if mapped:
            out[mapped] = (row[1] if len(row) > 1 else "").strip() or None
    if out.get("start_date"):
        try:
            out["start_date"] = datetime.strptime(out["start_date"], "%m/%d/%Y").date()
        except ValueError:
            out["start_date"] = None
    return out


def json_safe_header(parsed: dict) -> dict:
    out = dict(parsed)
    for key, value in list(out.items()):
        if isinstance(value, date):
            out[key] = value.isoformat()
    return out


def iter_csv_count_rows_from_bytes(
    file_bytes: bytes,
    header_meta: dict,
    vehicle_types: list[str],
    *,
    object_name: str = "",
) -> list[dict]:
    rows: list[dict] = []
    text_data = file_bytes.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text_data))
    headers: list[str] | None = None

    for raw_row in reader:
        if not raw_row:
            continue
        if headers is None:
            if (raw_row[0] or "").strip().upper() == "TIME":
                headers = [(cell or "").strip().upper() for cell in raw_row]
            continue

        row = {header: raw_row[idx] if idx < len(raw_row) else "" for idx, header in enumerate(headers or [])}
        interval_start = parse_interval_start(row.get("TIME", ""))
        if interval_start is None:
            continue

        source_row = {header: row.get(header, "") for header in headers or []}

        for movement in (headers or [])[1:]:
            movement = (movement or "").strip().upper()
            if not movement:
                continue

            entry_name, exit_name = movement_entry_exit(movement)
            count_value = parse_int(row.get(movement, "0"))
            count_type = csv_count_type(movement, vehicle_types)

            rows.append(
                {
                    "interval_start": interval_start,
                    "movement": movement,
                    "entry_name": entry_name,
                    "exit_name": exit_name,
                    "types": count_type,
                    "count_value": count_value,
                    "start_frame": None,
                    "end_frame": None,
                    "payload": {
                        "time": row.get("TIME"),
                        "movement": movement,
                        "count_value": count_value,
                        "count_type": count_type[0] if count_type else None,
                        "source_headers": headers,
                        "source_row": source_row,
                        "time_source": "csv_time_column",
                        "header": header_meta,
                    },
                }
            )

    return rows


def parse_csv_for_plot(
    file_bytes: bytes,
    object_name: str = "",
    filename: str = "",
) -> tuple[dict, list[dict]]:
    parsed_header = parse_csv_header_from_bytes(file_bytes)
    safe_header = json_safe_header(parsed_header)
    name = filename or Path(object_name).name
    vehicle_types = infer_vehicle_types(name, safe_header, object_name=object_name)
    rows = iter_csv_count_rows_from_bytes(
        file_bytes, safe_header, vehicle_types, object_name=object_name
    )
    rows = apply_manual_count_folder_types(rows, object_name)
    return safe_header, rows


# ── tmc_coversheet_parser.py ──────────────────────────────────────────────────

LOCATIONS_ALIASES: dict[str, set[str]] = {
    "location_number": {
        "location#", "locationno", "locationnumber", "loc#", "locno", "loc", "#", "no",
    },
    "ns_street": {
        "nsstreet", "nsstreetname", "northsouthstreet", "northsouth",
        "nstreet", "mainstreet", "street1", "streeta", "ns",
    },
    "ew_street": {
        "ewstreet", "ewstreetname", "eastweststreet", "eastwest",
        "estreet", "crossstreet", "street2", "streetb", "ew",
    },
    "city": {"city", "municipality", "locationcity"},
    "date": {"date", "countdate", "studydate", "daterecorded"},
    "control": {"control", "intersectioncontrol", "trafficcontrol", "signalcontrol"},
}


def clean_cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%m/%d/%Y")
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return str(value)
    return re.sub(r"\s+", " ", str(value)).strip()


def norm_header(value: Any) -> str:
    return re.sub(r"[^a-z0-9#]", "", clean_cell(value).lower())


def field_for_header(value: Any) -> str:
    header = norm_header(value)
    for field, names in LOCATIONS_ALIASES.items():
        if header in names:
            return field
    return ""


def normalize_project_id(raw: str) -> str:
    raw = raw or ""
    match_full = re.search(r"\d{2}-\d{6}-\d{3}", raw)
    if match_full:
        return match_full.group(0)
    match_base = re.search(r"\d{2}-\d{6}", raw)
    if match_base:
        return match_base.group(0)
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 11:
        return f"{digits[:2]}-{digits[2:8]}-{digits[8:11]}"
    if len(digits) >= 8:
        return f"{digits[:2]}-{digits[2:8]}"
    return raw.strip()


def get_project_base(project_id: str) -> str:
    formatted = normalize_project_id(project_id)
    match = re.search(r"\d{2}-\d{6}", formatted)
    return match.group(0) if match else formatted


def parse_location_index(value: Any, *, fallback_index: int | None = None) -> str | None:
    """ALG csv_ingest._parse_location_index — 1 → 001, \"001\" → 001."""
    raw = str(value or "").strip()
    match = re.search(r"\d+", raw)
    if match:
        return f"{int(match.group(0)):03d}"
    if fallback_index is not None:
        return f"{fallback_index:03d}"
    return None


def parse_manual_count_location_index(
    filename: str,
    header_meta: dict | None = None,
) -> str | None:
    """
    Resolve location index for a manual-count CSV from filename or header.

    Examples:
        26-430064 Cars-001.csv → 001
        26-040072-003.csv → 003
        location: 1 in CSV header → 001
    """
    stem = Path(filename).stem
    full = re.search(r"\b(\d{2}-\d{6})-(\d{3})\b", stem)
    if full:
        return full.group(2)
    trailing = re.search(r"-(\d{3})$", stem)
    if trailing:
        return trailing.group(1)
    if header_meta:
        return parse_location_index(header_meta.get("location_code"))
    return None


def build_dim_loc_payload(
    location_index: str,
    *,
    source: str = "locations_list",
    source_file: str | None = None,
) -> dict[str, Any]:
    """ALG dim_loc.payload shape for location_index lookups."""
    return {
        "location_index": location_index,
        "source": source,
        **({"source_file": source_file} if source_file else {}),
    }


def get_manual_count_project_base(filename: str) -> str:
    """Project base (e.g. 26-430064) from a manual-count filename."""
    match = re.search(r"\d{2}-\d{6}", filename)
    return match.group(0) if match else ""


def get_locations_list_project_base(filename: str) -> str:
    return get_manual_count_project_base(filename)


def resolve_manual_count_project_code(
    filename: str,
    destination_prefix: str,
    *,
    file_label: str = "file",
) -> tuple[str | None, str | None]:
    """
    Prefer project base from the uploaded filename; fall back to upload path.
    Returns (project_code, warning_if_path_mismatch).
    """
    file_base = get_manual_count_project_base(filename)
    path_base = get_project_base(destination_prefix.replace("/", "-"))
    warning: str | None = None
    if file_base and path_base and file_base != path_base:
        warning = (
            f"{file_label} is for {file_base}, upload path is {path_base}; "
            f"plotting under {file_base} from filename."
        )
    code = file_base or path_base or None
    return code, warning


def format_date(value: Any, datemode: int | None = None) -> str:
    if value in ("", None):
        return ""
    if isinstance(value, datetime):
        return value.strftime("%m/%d/%Y")
    if datemode is not None and isinstance(value, (int, float)):
        try:
            import xlrd

            return xlrd.xldate_as_datetime(value, datemode).strftime("%m/%d/%Y")
        except Exception:
            pass
    return clean_cell(value)


def build_locations_result(
    *,
    formatted_project_id: str,
    target_location_number: str,
    ns_street: str,
    ew_street: str,
    city: str,
    control: str,
    date_value: str,
) -> dict[str, Any]:
    location = f"{ns_street} & {ew_street}".strip(" &")
    return {
        "project_id": formatted_project_id,
        "project_base": get_project_base(formatted_project_id),
        "location_number": target_location_number,
        "location": location,
        "city": city,
        "control": control,
        "north_south_street": ns_street,
        "east_west_street": ew_street,
        "street_header_ns": ns_street,
        "street_header_ew": ew_street,
        "street_header_display": location,
        "date": date_value,
        "date_range": date_value,
    }


def locations_result_to_dim_loc_fields(result: dict[str, Any]) -> dict[str, str | None]:
    """Map ALG parse dict → dim_loc columns."""
    return {
        "loc_city": result.get("city") or None,
        "loc_street_ns": result.get("north_south_street") or None,
        "loc_street_ew": result.get("east_west_street") or None,
    }


def locations_result_payload(result: dict[str, Any]) -> dict[str, Any]:
    """Fields not stored on dim_loc columns (stored in tbl_proj_details.detail_desc)."""
    return {
        "project_id": result.get("project_id"),
        "project_base": result.get("project_base"),
        "location_number": result.get("location_number"),
        "location": result.get("location"),
        "control": result.get("control"),
        "date": result.get("date"),
        "date_range": result.get("date_range"),
        "street_header_display": result.get("street_header_display"),
    }


def parse_all_locations_rows_xlsx(file_bytes: bytes, project_base: str) -> list[dict[str, Any]]:
    import openpyxl

    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active
    header_row_idx, col_map = _find_openpyxl_header_row(ws)
    results: list[dict[str, Any]] = []

    for row_idx in range(header_row_idx + 1, (ws.max_row or 0) + 1):

        def read(key: str) -> Any:
            col = col_map.get(key)
            return ws.cell(row=row_idx, column=col).value if col else ""

        if not clean_cell(read("location_number")):
            continue
        loc_num = clean_cell(read("location_number")).zfill(3)

        formatted_project_id = f"{project_base}-{loc_num}" if project_base else loc_num
        results.append(
            build_locations_result(
                formatted_project_id=formatted_project_id,
                target_location_number=loc_num,
                ns_street=clean_cell(read("ns_street")),
                ew_street=clean_cell(read("ew_street")),
                city=clean_cell(read("city")),
                control=clean_cell(read("control")),
                date_value=format_date(read("date")),
            )
        )
    return results


def parse_all_locations_rows_xls(file_bytes: bytes, project_base: str) -> list[dict[str, Any]]:
    import xlrd

    wb = xlrd.open_workbook(file_contents=file_bytes)
    sheet = wb.sheet_by_index(0)
    header_row_idx, col_map = _find_xlrd_header_row(sheet)
    results: list[dict[str, Any]] = []

    for row_idx in range(header_row_idx + 1, sheet.nrows):

        def read(key: str) -> Any:
            col = col_map.get(key)
            return sheet.cell_value(row_idx, col) if col is not None else ""

        if not clean_cell(read("location_number")):
            continue
        loc_num = clean_cell(read("location_number")).zfill(3)
        formatted_project_id = f"{project_base}-{loc_num}" if project_base else loc_num
        results.append(
            build_locations_result(
                formatted_project_id=formatted_project_id,
                target_location_number=loc_num,
                ns_street=clean_cell(read("ns_street")),
                ew_street=clean_cell(read("ew_street")),
                city=clean_cell(read("city")),
                control=clean_cell(read("control")),
                date_value=format_date(read("date"), wb.datemode),
            )
        )
    return results


def _find_openpyxl_header_row(ws) -> tuple[int, dict[str, int]]:
    best_row = -1
    best_map: dict[str, int] = {}
    for row in ws.iter_rows():
        col_map: dict[str, int] = {}
        for cell in row:
            field = field_for_header(cell.value)
            if field:
                col_map[field] = cell.column
        if len(col_map) > len(best_map):
            best_row = row[0].row
            best_map = col_map
        if {"location_number", "ns_street", "ew_street"}.issubset(col_map):
            return row[0].row, col_map
    if best_map:
        return best_row, best_map
    raise ValueError(
        "Could not find the Locations List header row. "
        "Expected columns for Location #, NS Street, and EW Street."
    )


def _find_xlrd_header_row(sheet) -> tuple[int, dict[str, int]]:
    best_row = -1
    best_map: dict[str, int] = {}
    for row_idx in range(sheet.nrows):
        col_map: dict[str, int] = {}
        for col_idx in range(sheet.ncols):
            field = field_for_header(sheet.cell_value(row_idx, col_idx))
            if field:
                col_map[field] = col_idx
        if len(col_map) > len(best_map):
            best_row = row_idx
            best_map = col_map
        if {"location_number", "ns_street", "ew_street"}.issubset(col_map):
            return row_idx, col_map
    if best_map:
        return best_row, best_map
    raise ValueError(
        "Could not find the Locations List header row. "
        "Expected columns for Location #, NS Street, and EW Street."
    )


def resolve_locations_list_project_code(
    filename: str,
    destination_prefix: str,
    *,
    plot_project_code: str | None = None,
) -> tuple[str | None, str | None]:
    """
    Project for dim_loc rows from a Locations List.

    Filename project codes are ignored when plot_project_code is set (dominant CSV
    project from the upload batch) or when the upload path already has a project base.
    """
    path_base = get_project_base(destination_prefix.replace("/", "-"))
    file_base = get_locations_list_project_base(filename)

    if plot_project_code:
        code = get_project_base(plot_project_code) or plot_project_code.strip() or None
    elif path_base:
        code = path_base
    else:
        code = file_base or None

    warning: str | None = None
    if file_base and code and file_base != code:
        warning = (
            f"Locations List filename references {file_base}; plotting under {code}."
        )
    return code, warning


def parse_locations_list_bytes(
    file_bytes: bytes,
    filename: str,
    project_base: str,
) -> list[dict[str, Any]]:
    suffix = Path(filename).suffix.lower()
    if suffix == ".xls":
        return parse_all_locations_rows_xls(file_bytes, project_base)
    return parse_all_locations_rows_xlsx(file_bytes, project_base)
