"""NDS Screenline / Pedestrian & Bikes multi-header count grids.

Two common layouts share a TIME column and mode blocks (Peds/Pedestrian, Bikes):

1. **Screenline Study** (private / Calabasas-style .xls):
   - Mode row: TIME | Peds … | Bikes …
   - Facility: Sidewalk / Street / Bike Lane
   - Side: East Side / West Side (or North/South)
   - Direction: NB / SB (or EB / WB)
   - Interval rows with Excel time fractions or clock values

2. **Pedestrian & Bikes Study** (NYS RPBPI .xlsx):
   - TIME | Pedestrian A–H | TOTAL | TIME | Bikes 1–8 | TOTAL
   - Channel letter/number row, then interval rows
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from app.count_data.lookups import sync_obs_movement
from app.ingest.extractors.adapters.cod_form_utils import (
    label_value,
    matrix_contains_text,
    norm_cell,
)
from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code

_DIR_TOKENS = {"NB", "SB", "EB", "WB"}
_SIDE_RE = re.compile(r"^(east|west|north|south)\s+side$", re.I)
_FACILITY_TOKENS = {"sidewalk", "street", "bike lane", "bikelane"}
_MODE_PED = frozenset({"peds", "ped", "pedestrian", "pedestrians"})
_MODE_BIKE = frozenset({"bikes", "bike", "bicycle", "bicycles"})
_STOP_PREFIXES = (
    "TOTAL",
    "PEAK",
    "VOLUME STATS",
    "AM HOURLY",
    "PM HOURLY",
    "NOON",
    "GRAND TOTAL",
)
_CHANNEL_RE = re.compile(r"^[A-H]$|^\d{1,2}$", re.I)
_INTERVAL_COL_RE = re.compile(r"^I(\d{1,2})-([1-4])$", re.I)
_SYNTHETIC_HEADER_RE = re.compile(r"^(col|time|total)(_\d+)?$", re.I)


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _norm_upper(value: Any) -> str:
    return str(value if value is not None else "").strip().upper()


def _is_time_header(cell: Any) -> bool:
    # Exact TIME only — TMC sheets use "Start Time" with a Peds column and must not match.
    return _norm_upper(cell) == "TIME"


def _mode_metric(cell: Any) -> tuple[str, str] | None:
    key = norm_cell(cell)
    if key in _MODE_PED:
        return "Pedestrian Count", "BT-PEDS"
    if key in _MODE_BIKE:
        return "Bicycle Count", "BT-BIKES"
    return None


def _mode_row_has_ped_and_bike(row: list[Any]) -> bool:
    modes = {_mode_metric(c)[1] for c in row if _mode_metric(c)}
    return "BT-PEDS" in modes and "BT-BIKES" in modes


def _looks_like_tmc_header(row: list[Any]) -> bool:
    tokens = {norm_cell(c) for c in row if str(c or "").strip()}
    if {"left", "thru"} <= tokens or {"rgt", "right"} & tokens:
        return True
    if tokens & {"nl", "nt", "nr", "nbl", "nbt", "nbr", "app. total", "app total"}:
        return True
    return False


def _dir_token(cell: Any) -> str | None:
    token = _norm_upper(cell)
    return token if token in _DIR_TOKENS else None


def _is_stop_row(row: list[Any]) -> bool:
    first = _norm_upper(row[0] if row else "")
    if not first:
        return False
    return any(first.startswith(p) for p in _STOP_PREFIXES)


def _parse_excel_serial(raw: Any) -> datetime | None:
    try:
        serial = float(raw)
    except (TypeError, ValueError):
        return None
    if serial < 20000 or serial > 80000:
        return None
    base = datetime(1899, 12, 30)
    whole = int(serial)
    fraction = serial - whole
    return base + timedelta(days=whole, seconds=round(fraction * 86400))


def _study_date(matrix: list[list[Any]]) -> date | None:
    raw = label_value(matrix, "date", "study date")
    if raw:
        parsed = _parse_ts(raw) or _parse_excel_serial(raw)
        if parsed is not None and parsed.year > 1971:
            return parsed.date()
    for row in matrix[:20]:
        for idx, cell in enumerate(row):
            if _norm_upper(cell).rstrip(":") != "DATE":
                continue
            for value in row[idx + 1 : idx + 4]:
                parsed = _parse_ts(value) or _parse_excel_serial(value)
                if parsed is not None and parsed.year > 1971:
                    return parsed.date()
    for row in matrix[:20]:
        for cell in row:
            parsed = _parse_ts(cell) or _parse_excel_serial(cell)
            if parsed is not None and parsed.year > 1971 and parsed.time() == time.min:
                return parsed.date()
    return None


def _fill_preamble_meta(matrix: list[list[Any]], meta: StudyMetadata, *, project_hint: str | None, source_file: str) -> None:
    if meta.project_id is None:
        meta.project_id = parse_project_code(
            project_hint
            or label_value(matrix, "site id", "project #", "project id", "project")
            or source_file
        )
    if meta.location_on is None:
        meta.location_on = label_value(matrix, "location", "loc description")
    if meta.city is None:
        meta.city = label_value(matrix, "city")
    if meta.station_id is None:
        site = label_value(matrix, "site id")
        if site and "-" in site:
            # 26-380034-001 → location index 001
            parts = site.rsplit("-", 1)
            if len(parts) == 2 and parts[1].isdigit():
                meta.station_id = parts[1]


def _is_synthetic_header(cell: Any) -> bool:
    """Reader fills blank Excel headers as col / col_1 / TIME_1 / TOTAL_1."""
    return bool(_SYNTHETIC_HEADER_RE.match(str(cell or "").strip()))


def _forward_fill(row: list[Any]) -> list[Any]:
    out: list[Any] = []
    last = None
    for cell in row:
        text = str(cell if cell is not None else "").strip()
        if text:
            last = cell
            out.append(cell)
        else:
            out.append(last)
    return out


def _forward_fill_mode(row: list[Any]) -> list[Any]:
    """Carry Pedestrian/Bikes across blank/synthetic span columns; stop at TOTAL/TIME."""
    out: list[Any] = []
    last = None
    for cell in row:
        if _is_synthetic_header(cell) or not str(cell if cell is not None else "").strip():
            out.append(last)
            continue
        if _is_time_header(cell) or _norm_upper(cell) == "TOTAL":
            last = None
            out.append(cell)
            continue
        if _mode_metric(cell):
            last = cell
        out.append(cell)
    return out


def _find_mode_header_row(matrix: list[list[Any]]) -> int | None:
    for idx, row in enumerate(matrix):
        if not row:
            continue
        if not _is_time_header(row[0]):
            continue
        if _looks_like_tmc_header(row):
            continue
        if not _mode_row_has_ped_and_bike(row):
            continue
        return idx
    return None


def _is_screenline_facility_row(row: list[Any]) -> bool:
    hits = sum(1 for c in row if norm_cell(c) in _FACILITY_TOKENS)
    return hits >= 2


def _is_side_row(row: list[Any]) -> bool:
    hits = sum(1 for c in row if _SIDE_RE.match(str(c or "").strip()))
    return hits >= 2


def _is_direction_row(row: list[Any]) -> bool:
    hits = sum(1 for c in row if _dir_token(c))
    return hits >= 2


def _is_channel_label_row(row: list[Any]) -> bool:
    """Pedestrian A–H / Bikes 1–8 label row under the mode header."""
    labels = [str(c or "").strip() for c in row[1:] if str(c or "").strip()]
    if len(labels) < 3:
        return False
    hits = sum(1 for lab in labels if _CHANNEL_RE.match(lab) or lab.upper() == "TOTAL")
    return hits >= 3


def sheet_has_nds_screenline_layout(sheet: TableSheet) -> bool:
    matrix = _sheet_matrix(sheet)
    mode_idx = _find_mode_header_row(matrix)
    if mode_idx is None:
        return False
    title_hit = (
        matrix_contains_text(matrix, "screenline study")
        or matrix_contains_text(matrix, "pedestrian & bikes study")
        or matrix_contains_text(matrix, "pedestrian and bikes study")
    )
    window = matrix[mode_idx : mode_idx + 5]
    full_screenline = (
        any(_is_screenline_facility_row(r) for r in window)
        and any(_is_side_row(r) for r in window)
        and any(_is_direction_row(r) for r in window)
    )
    channel_style = any(_is_channel_label_row(r) for r in window)
    # Require a study title or a complete multi-header block — never bare TIME+Peds.
    return bool((title_hit and (full_screenline or channel_style)) or full_screenline or (title_hit and channel_style))


def _build_screenline_columns(
    mode_row: list[Any],
    facility_row: list[Any],
    side_row: list[Any],
    dir_row: list[Any],
) -> list[tuple[int, str, str, str | None]]:
    """Return (col_idx, metric, vehicle_class, segment_label) for count columns."""
    width = max(len(mode_row), len(facility_row), len(side_row), len(dir_row))
    mode_ff = _forward_fill_mode(list(mode_row) + [None] * (width - len(mode_row)))
    fac_ff = _forward_fill(list(facility_row) + [None] * (width - len(facility_row)))
    side_ff = _forward_fill(list(side_row) + [None] * (width - len(side_row)))
    cols: list[tuple[int, str, str, str | None]] = []
    for idx in range(1, width):
        movement = _dir_token(dir_row[idx] if idx < len(dir_row) else None)
        if not movement:
            continue
        mode = _mode_metric(mode_ff[idx] if idx < len(mode_ff) else None)
        if not mode:
            continue
        metric, vclass = mode
        facility = str((fac_ff[idx] if idx < len(fac_ff) else None) or "").strip()
        side = str((side_ff[idx] if idx < len(side_ff) else None) or "").strip()
        parts = [p for p in (side, facility) if p]
        segment = " / ".join(parts) if parts else None
        cols.append((idx, metric, vclass, segment))
    return cols


def _build_channel_columns(mode_row: list[Any], channel_row: list[Any]) -> list[tuple[int, str, str, str]]:
    """Return (col_idx, metric, vehicle_class, channel_label) skipping TOTAL."""
    width = max(len(mode_row), len(channel_row))
    mode_ff = _forward_fill_mode(list(mode_row) + [None] * (width - len(mode_row)))
    cols: list[tuple[int, str, str, str]] = []
    for idx in range(1, width):
        label = str((channel_row[idx] if idx < len(channel_row) else None) or "").strip()
        if not label or label.upper() == "TOTAL":
            continue
        if not _CHANNEL_RE.match(label):
            continue
        mode = _mode_metric(mode_ff[idx] if idx < len(mode_ff) else None)
        if not mode:
            continue
        metric, vclass = mode
        cols.append((idx, metric, vclass, label.upper()))
    return cols


def _row_start_time(cell: Any, *, study_date: date) -> datetime | None:
    t = _parse_time_only(cell)
    if t is not None:
        return datetime.combine(study_date, t)
    # Excel time-as-fraction of day (0.29166… = 07:00)
    try:
        serial = float(cell)
    except (TypeError, ValueError):
        return None
    if 0 <= serial < 1.5:
        seconds = int(round((serial % 1) * 86400))
        return datetime.combine(study_date, time.min) + timedelta(seconds=seconds)
    parsed = _parse_excel_serial(cell)
    if parsed is not None:
        return datetime.combine(study_date, parsed.time())
    return None


def extract_nds_screenline_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None = None,
) -> tuple[list[Observation], list[str]]:
    matrix = _sheet_matrix(sheet)
    mode_idx = _find_mode_header_row(matrix)
    if mode_idx is None:
        return [], []

    study_date = _study_date(matrix) or (meta.study_date.date() if meta.study_date else None) or date.today()
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    _fill_preamble_meta(matrix, meta, project_hint=project_hint, source_file=source_file)
    meta.interval_min = meta.interval_min or 15

    mode_row = matrix[mode_idx]
    facility_row = side_row = dir_row = channel_row = None
    data_start = mode_idx + 1
    for look in range(1, 5):
        idx = mode_idx + look
        if idx >= len(matrix):
            break
        row = matrix[idx]
        if _is_screenline_facility_row(row) and facility_row is None:
            facility_row = row
            data_start = idx + 1
            continue
        if _is_side_row(row) and side_row is None:
            side_row = row
            data_start = idx + 1
            continue
        if _is_direction_row(row) and dir_row is None:
            dir_row = row
            data_start = idx + 1
            continue
        if _is_channel_label_row(row) and channel_row is None:
            channel_row = row
            data_start = idx + 1
            continue

    columns: list[tuple[int, str, str, str | None]]
    use_movement = False
    if facility_row is not None and side_row is not None and dir_row is not None:
        columns = [
            (c, m, v, seg)
            for c, m, v, seg in _build_screenline_columns(mode_row, facility_row, side_row, dir_row)
        ]
        use_movement = True
    elif channel_row is not None:
        columns = [
            (c, m, v, ch) for c, m, v, ch in _build_channel_columns(mode_row, channel_row)
        ]
    else:
        return [], [f"Sheet '{sheet.name}': screenline mode header found but column map incomplete"]

    if not columns:
        return [], [f"Sheet '{sheet.name}': no countable screenline columns"]

    observations: list[Observation] = []
    warnings: list[str] = []
    for row in matrix[data_start:]:
        if not row or _is_stop_row(row):
            if observations:
                break
            continue
        # Skip blank / repeated header rows
        if _is_time_header(row[0]) or _is_direction_row(row) or _is_side_row(row):
            continue
        ts = _row_start_time(row[0], study_date=study_date)
        if ts is None:
            continue
        for col_idx, metric, vclass, dim in columns:
            raw = row[col_idx] if col_idx < len(row) else None
            value = _dec(raw)
            if not is_present_obs_value(value):
                continue
            obs = Observation(
                obs_timestamp=ts,
                metric=metric,
                value=value,
                vehicle_class=vclass,
                worksheet=sheet.name,
                source_file=source_file,
            )
            if use_movement:
                movement = _dir_token(
                    dir_row[col_idx] if dir_row and col_idx < len(dir_row) else None
                )
                obs.movement = movement
                obs.direction = movement
                obs.segment = dim
            else:
                obs.lane = dim
                obs.segment = dim
            sync_obs_movement(obs)
            observations.append(obs)

    return observations, warnings


class NdsScreenlineBikesPedsAdapter:
    """NDS Screenline Study and Pedestrian & Bikes Study grids."""

    id = "nds_screenline_bikes_peds"
    deliverable_type = "Bikes and Peds"
    priority = 89
    min_confidence = 0.55

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"excel", "xls"}:
            return 0.0
        hits = sum(1 for sheet in workbook.sheets if sheet_has_nds_screenline_layout(sheet))
        if hits == 0:
            return 0.0
        return 0.92 if hits >= 1 else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint),
            source_file=source_file,
            interval_min=15,
        )
        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            if norm_cell(sheet.name) in {"aerial", "totals", "summary", "cover"}:
                continue
            sheet_obs, sheet_warnings = extract_nds_screenline_sheet(
                sheet,
                meta=meta,
                source_file=source_file,
                project_hint=project_hint,
            )
            warnings.extend(sheet_warnings)
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)

        if not observations:
            raise ValueError(f"{self.id}: no observations produced for {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
            warnings=warnings,
        )


def sheet_has_nys_dtbpi_layout(sheet: TableSheet) -> bool:
    headers = {norm_cell(h) for h in sheet.headers}
    if "site_id" not in headers and "site id" not in headers:
        return False
    interval_hits = sum(1 for h in sheet.headers if _INTERVAL_COL_RE.match(str(h or "").strip()))
    return interval_hits >= 8


def extract_nys_dtbpi_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None = None,
) -> tuple[list[Observation], list[str]]:
    """NYS DTBPI CSV: Site_ID row with I{hour}-{quarter} 15-min bins."""
    if not sheet_has_nys_dtbpi_layout(sheet):
        return [], []

    headers = list(sheet.headers)
    interval_cols: list[tuple[str, time]] = []
    for h in headers:
        match = _INTERVAL_COL_RE.match(str(h or "").strip())
        if not match:
            continue
        hour = int(match.group(1))
        quarter = int(match.group(2))
        if hour > 23 or quarter not in {1, 2, 3, 4}:
            continue
        minute = (quarter - 1) * 15
        interval_cols.append((h, time(hour, minute)))

    if not interval_cols:
        return [], []

    def _col(*aliases: str) -> str | None:
        wanted = {a.lower() for a in aliases}
        for h in headers:
            if norm_cell(h) in wanted:
                return h
        return None

    site_col = _col("site_id", "site id")
    start_col = _col("count_start_time", "count start time")
    year_col = _col("year")
    month_col = _col("month")
    day_col = _col("day")
    type_col = _col("type_of_count", "type of count")
    nys_dir_col = _col("nys_dir", "nys dir")
    road_col = _col("road_name", "road name")

    observations: list[Observation] = []
    for row in sheet.rows:
        year = _dec(row.get(year_col) if year_col else None)
        month = _dec(row.get(month_col) if month_col else None)
        day = _dec(row.get(day_col) if day_col else None)
        study_day: date | None = None
        try:
            if year is not None and month is not None and day is not None:
                study_day = date(int(year), int(month), int(day))
        except ValueError:
            study_day = None
        if study_day is None and meta.study_date:
            study_day = meta.study_date.date()
        if study_day is None:
            study_day = date.today()
        if meta.study_date is None:
            meta.study_date = datetime.combine(study_day, time.min)

        site = str(row.get(site_col) or "").strip() if site_col else ""
        if meta.project_id is None:
            meta.project_id = parse_project_code(project_hint or site or source_file)
        if meta.location_on is None and road_col:
            meta.location_on = str(row.get(road_col) or "").strip() or None

        fac_col = _col("facility type", "facility_type")
        fac = norm_cell(row.get(fac_col) if fac_col else "")
        count_type = str(row.get(type_col) or "").strip() if type_col else ""
        # NYS exports: Facility Type / Type_of_Count often encode mode (2 ≈ bikes).
        if "bike" in fac or count_type in {"2"}:
            metric, vclass = "Bicycle Count", "BT-BIKES"
        else:
            metric, vclass = "Pedestrian Count", "BT-PEDS"
        nys_dir = str(row.get(nys_dir_col) or "").strip() if nys_dir_col else ""
        movement = {"1": "NB", "2": "SB", "3": "EB", "4": "WB"}.get(nys_dir)

        for header, t in interval_cols:
            value = _dec(row.get(header))
            if not is_present_obs_value(value):
                continue
            obs = Observation(
                obs_timestamp=datetime.combine(study_day, t),
                metric=metric,
                value=value,
                movement=movement,
                direction=movement,
                vehicle_class=vclass,
                worksheet=sheet.name,
                source_file=source_file,
                dimensions={"site_id": site or None, "count_start_time": row.get(start_col) if start_col else None},
            )
            sync_obs_movement(obs)
            observations.append(obs)

    return observations, []


class NysDtbpiIntervalsAdapter:
    """NYS DTBPI / DTBPI-style CSV with I0-1..I23-4 interval columns."""

    id = "nys_dtbpi_intervals"
    deliverable_type = "Bikes and Peds"
    priority = 86
    min_confidence = 0.55

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"csv", "excel", "text"}:
            return 0.0
        hits = sum(1 for sheet in workbook.sheets if sheet_has_nys_dtbpi_layout(sheet))
        if hits == 0:
            return 0.0
        return 0.9

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint),
            source_file=source_file,
            interval_min=15,
        )
        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []
        for sheet in workbook.sheets:
            sheet_obs, sheet_warnings = extract_nys_dtbpi_sheet(
                sheet, meta=meta, source_file=source_file, project_hint=project_hint
            )
            warnings.extend(sheet_warnings)
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)
        if not observations:
            raise ValueError(f"{self.id}: no observations produced for {source_file}")
        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
            warnings=warnings,
        )
