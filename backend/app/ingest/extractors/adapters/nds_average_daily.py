"""NDS Average Daily Volume / Class / Speed summary reports.

Title rows like ``AVERAGE DAILY VOLUME``, ``Classification Count Average Weekday``,
or ``Speed Count Average Weekday`` — hourly (not 15-min) directional summaries.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from app.count_data.lookups import sync_obs_movement
from app.ingest.extractors.adapters.cod_form_utils import label_value, norm_cell
from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code

_TITLE_MARKERS = (
    "average daily volume",
    "classification count average",
    "speed count average",
)
_DIR_RE = re.compile(r"^(north|south|east|west)\s*bound$", re.I)
_SPEED_BIN_RE = re.compile(r"^\d+(\.\d+)?\s*-\s*\d+(\.\d+)?$|^\d+\s*\+$|^\d+\s*\+\s*$", re.I)
_STOP_PREFIXES = ("TOTAL", "AVERAGE", "ADT", "PEAK", "GRAND")


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _norm_upper(value: Any) -> str:
    return str(value if value is not None else "").strip().upper()


def _collapsed(text: str) -> str:
    return " ".join(str(text or "").split()).lower()


def _matrix_has(matrix: list[list[Any]], needle: str) -> bool:
    key = _collapsed(needle)
    for row in matrix:
        for cell in row:
            if key in _collapsed(str(cell or "")):
                return True
    return False


def workbook_is_average_daily_report(workbook: RawWorkbook) -> bool:
    for sheet in workbook.sheets:
        matrix = _sheet_matrix(sheet)
        if any(_matrix_has(matrix, marker) for marker in _TITLE_MARKERS):
            return True
    return False


def _dir_token(cell: Any) -> str | None:
    text = str(cell or "").strip()
    match = _DIR_RE.match(text)
    if not match:
        token = _norm_upper(cell)
        return token if token in {"NB", "SB", "EB", "WB"} else None
    return {"north": "NB", "south": "SB", "east": "EB", "west": "WB"}[match.group(1).lower()]


def _study_date(matrix: list[list[Any]]) -> date | None:
    raw = label_value(matrix, "date", "start time", "start date")
    if raw:
        parsed = _parse_ts(raw)
        if parsed is not None and parsed.year > 1971:
            return parsed.date()
    for row in matrix[:15]:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971:
                return parsed.date()
    return None


def _fill_meta(matrix: list[list[Any]], meta: StudyMetadata, *, project_hint: str | None, source_file: str) -> None:
    if meta.project_id is None:
        meta.project_id = parse_project_code(
            project_hint or label_value(matrix, "project #", "project id", "project") or source_file
        )
    if meta.city is None:
        meta.city = label_value(matrix, "city")
    if meta.location_on is None:
        # Location often sits alone on a preamble row (no label)
        for row in matrix[:8]:
            cells = [str(c or "").strip() for c in row if str(c or "").strip()]
            if len(cells) == 1 and ":" not in cells[0] and "average" not in cells[0].lower():
                if "prepared" in cells[0].lower() or "nds" in cells[0].lower():
                    continue
                meta.location_on = cells[0]
                break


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


def _row_time(cell: Any, *, study_date: date) -> datetime | None:
    t = _parse_time_only(cell)
    if t is not None:
        return datetime.combine(study_date, t)
    try:
        serial = float(cell)
    except (TypeError, ValueError):
        return None
    if 0 <= serial < 1.5:
        seconds = int(round((serial % 1) * 86400))
        return datetime.combine(study_date, time.min) + timedelta(seconds=seconds)
    return None


def _is_stop_row(row: list[Any]) -> bool:
    first = _norm_upper(row[0] if row else "")
    if not first:
        # Ending Hour label in col0 with time in col1/col2
        return False
    return any(first.startswith(p) for p in _STOP_PREFIXES) and _row_time(row[0], study_date=date.today()) is None


def extract_average_volume_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> tuple[list[Observation], list[str]]:
    matrix = _sheet_matrix(sheet)
    if not _matrix_has(matrix, "average daily volume"):
        return [], []

    study_date = _study_date(matrix) or date.today()
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    _fill_meta(matrix, meta, project_hint=project_hint, source_file=source_file)
    meta.interval_min = meta.interval_min or 60

    # Find direction header row (North Bound / South Bound …)
    dir_idx = None
    for idx, row in enumerate(matrix):
        hits = sum(1 for c in row if _dir_token(c))
        if hits >= 2:
            dir_idx = idx
            break
    if dir_idx is None:
        return [], [f"Sheet '{sheet.name}': no directional headers for average daily volume"]

    dir_row = matrix[dir_idx]
    # Day labels sit on the row above when present (Wed / Thu / Weekday Average)
    day_row = _forward_fill(matrix[dir_idx - 1]) if dir_idx > 0 else [None] * len(dir_row)
    columns: list[tuple[int, str, str | None]] = []
    for col_idx, cell in enumerate(dir_row):
        movement = _dir_token(cell)
        if not movement:
            continue
        day_label = str((day_row[col_idx] if col_idx < len(day_row) else None) or "").strip() or None
        # Prefer raw day columns over Weekday Average when both exist — keep all
        columns.append((col_idx, movement, day_label))

    observations: list[Observation] = []
    for row in matrix[dir_idx + 1 :]:
        if not row:
            continue
        # Time may be in col0 or col1
        ts = None
        for cell in row[:3]:
            ts = _row_time(cell, study_date=study_date)
            if ts is not None:
                break
        if ts is None:
            if observations and _is_stop_row(row):
                break
            continue
        for col_idx, movement, day_label in columns:
            value = _dec(row[col_idx] if col_idx < len(row) else None)
            if not is_present_obs_value(value):
                continue
            obs = Observation(
                obs_timestamp=ts,
                metric="Volume Count",
                value=value,
                movement=movement,
                direction=movement,
                worksheet=sheet.name,
                source_file=source_file,
                dimensions={"day_label": day_label} if day_label else {},
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations, []


def extract_average_speed_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> tuple[list[Observation], list[str]]:
    matrix = _sheet_matrix(sheet)
    if not _matrix_has(matrix, "speed count average"):
        return [], []

    study_date = _study_date(matrix) or (meta.study_date.date() if meta.study_date else date.today())
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    _fill_meta(matrix, meta, project_hint=project_hint, source_file=source_file)
    meta.interval_min = meta.interval_min or 60

    header_idx = None
    for idx, row in enumerate(matrix):
        bins = sum(1 for c in row if _SPEED_BIN_RE.match(str(c or "").strip()))
        if bins >= 3 and any(norm_cell(c) == "time" for c in row):
            header_idx = idx
            break
    if header_idx is None:
        return [], []

    header = matrix[header_idx]
    bin_cols = [
        (i, str(c).strip())
        for i, c in enumerate(header)
        if _SPEED_BIN_RE.match(str(c or "").strip())
    ]
    time_col = next((i for i, c in enumerate(header) if norm_cell(c) == "time"), 2)

    observations: list[Observation] = []
    for row in matrix[header_idx + 1 :]:
        if not row:
            continue
        ts = _row_time(row[time_col] if time_col < len(row) else None, study_date=study_date)
        if ts is None:
            # Ending Hour in col0
            for cell in row[:3]:
                ts = _row_time(cell, study_date=study_date)
                if ts is not None:
                    break
        if ts is None:
            continue
        for col_idx, bin_label in bin_cols:
            value = _dec(row[col_idx] if col_idx < len(row) else None)
            if not is_present_obs_value(value):
                continue
            observations.append(
                Observation(
                    obs_timestamp=ts,
                    metric="Speed Bin Count",
                    value=value,
                    lane=bin_label,
                    worksheet=sheet.name,
                    source_file=source_file,
                    dimensions={"speed_bin": bin_label},
                )
            )
    return observations, []


class NdsAverageDailyAdapter:
    """Average Daily Volume / Class / Speed weekday summary workbooks."""

    id = "nds_average_daily"
    deliverable_type = "ATR Volume"
    priority = 91
    min_confidence = 0.55

    def infer_deliverable_type(self, workbook: RawWorkbook) -> str:
        has_volume = False
        has_speed_only = False
        for sheet in workbook.sheets:
            matrix = _sheet_matrix(sheet)
            if _matrix_has(matrix, "average daily volume"):
                has_volume = True
            if _matrix_has(matrix, "speed count average"):
                has_speed_only = True
        if has_volume:
            return "ATR Volume"
        if has_speed_only:
            return "ATR Speed"
        return "ATR Volume"

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"excel", "xls"}:
            return 0.0
        return 0.96 if workbook_is_average_daily_report(workbook) else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.infer_deliverable_type(workbook),
            project_id=parse_project_code(project_hint),
            source_file=source_file,
            interval_min=60,
        )
        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            for extractor in (extract_average_volume_sheet, extract_average_speed_sheet):
                sheet_obs, sheet_warnings = extractor(
                    sheet, meta=meta, source_file=source_file, project_hint=project_hint
                )
                warnings.extend(sheet_warnings)
                if sheet_obs:
                    observations.extend(sheet_obs)
                    if sheet.name not in sheets_used:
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
