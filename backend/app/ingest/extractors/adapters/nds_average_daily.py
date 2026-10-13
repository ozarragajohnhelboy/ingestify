"""NDS Average Daily Volume / Class / Speed summary reports.

Title rows like ``AVERAGE DAILY VOLUME``, ``Classification Count Average Weekday``,
or ``Speed Count Average Weekday`` — hourly directional summaries.

Only raw hour/direction cells are stored. Weekday averages, totals, peaks, ADT,
percentiles, and axle summaries are skipped. Volume day columns keep their own
date. A 12-hour clock that restarts at 1:00 after noon is read as 13:00–23:00.
Class columns F1–F13 become FHWA vehicle types. Speed bins store the range's
upper bound (``70 +`` becomes 75).
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from decimal import Decimal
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
_DIR_RE = re.compile(r"^(north|south|east|west)(?:\s*bound)?$", re.I)
_READER_SUFFIX_RE = re.compile(r"_\d+$")
_SPEED_BIN_RE = re.compile(
    r"^\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?$|^\d+(?:\.\d+)?\s*\+$",
    re.I,
)
_FHWA_COL_RE = re.compile(r"^(?:F|#|CLASS)\s*(\d+)$", re.I)
_AGGREGATE_RE = re.compile(
    r"^(total|grand|avg\.?|average|percent|cum\.?|combined|comb\.?|adt|aadt|"
    r"am\s*peak|pm\s*peak|peak|vol\.?|day|no\.?\s*of\s*axles|number\s+of)\b",
    re.I,
)
_WEEKDAY = {
    "mon": 0,
    "monday": 0,
    "tue": 1,
    "tues": 1,
    "tuesday": 1,
    "wed": 2,
    "wednesday": 2,
    "thu": 3,
    "thur": 3,
    "thurs": 3,
    "thursday": 3,
    "fri": 4,
    "friday": 4,
    "sat": 5,
    "saturday": 5,
    "sun": 6,
    "sunday": 6,
}
_DIR_CODE = {"north": "NB", "south": "SB", "east": "EB", "west": "WB"}


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _collapsed(text: str) -> str:
    return " ".join(str(text or "").split()).lower()


def _header_base(cell: Any) -> str:
    """Drop the ``_1`` suffix the Excel reader adds to duplicate headers."""
    return _READER_SUFFIX_RE.sub("", str(cell or "").strip())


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
    text = _header_base(cell)
    match = _DIR_RE.match(text)
    if match:
        return _DIR_CODE[match.group(1).lower()]
    token = text.upper()
    return token if token in {"NB", "SB", "EB", "WB"} else None


def _study_date(matrix: list[list[Any]]) -> date | None:
    raw = label_value(matrix, "date", "start time", "start date")
    if raw:
        parsed = _parse_ts(raw)
        if parsed is not None and parsed.year > 1971 and not isinstance(raw, time):
            return parsed.date()
    for row in matrix[:20]:
        for cell in row:
            if isinstance(cell, time):
                continue
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971 and not isinstance(cell, time):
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
        for row in matrix[:8]:
            cells = [str(c or "").strip() for c in row if str(c or "").strip()]
            if len(cells) == 1 and ":" not in cells[0] and "average" not in cells[0].lower():
                if "prepared" in cells[0].lower() or cells[0].lower() == "nds":
                    continue
                meta.location_on = cells[0]
                break


def _weekday_index(text: str) -> int | None:
    return _WEEKDAY.get(re.sub(r"[^a-z]", "", text.lower()))


def _is_aggregate_label(text: str) -> bool:
    collapsed = " ".join(str(text or "").split())
    if not collapsed:
        return False
    if "average" in collapsed.lower():
        return True
    return _AGGREGATE_RE.match(collapsed) is not None


def _row_label_texts(row: list[Any]) -> list[str]:
    texts: list[str] = []
    for cell in row[:4]:
        if cell is None or isinstance(cell, (time, datetime, date)):
            continue
        if _parse_time_only(cell) is not None:
            continue
        text = str(cell).strip()
        if text:
            texts.append(text)
    return texts


def _is_aggregate_row(row: list[Any]) -> bool:
    return any(_is_aggregate_label(text) for text in _row_label_texts(row))


def _column_dates(day_row: list[Any], *, anchor: date) -> list[date | None]:
    """Map each header column to a calendar day, skipping average/total columns."""
    out: list[date | None] = []
    last: date | None = None
    for cell in day_row:
        text = " ".join(str(cell or "").split())
        lowered = text.lower()
        if not text or lowered in {"start time", "time"}:
            out.append(last)
            continue
        if _is_aggregate_label(text):
            last = None
            out.append(None)
            continue
        parsed = None if isinstance(cell, time) else _parse_ts(cell)
        if parsed is not None and parsed.year > 1971 and not isinstance(cell, time):
            last = parsed.date()
            out.append(last)
            continue
        weekday = _weekday_index(text)
        if weekday is not None:
            delta = (weekday - anchor.weekday()) % 7
            candidate = anchor + timedelta(days=delta)
            if last is not None and candidate <= last:
                candidate = candidate + timedelta(days=7)
            last = candidate
            out.append(last)
            continue
        out.append(last)
    return out


class _HalfDayClock:
    """Turn a 12-hour sheet that repeats 1:00 after noon into 13:00–23:00.

    Sheets that already use 13:00–23:00 are left unchanged.
    """

    def __init__(self) -> None:
        self._after_noon = False

    def apply(self, raw: time) -> time:
        hour = raw.hour
        if self._after_noon and 1 <= hour <= 11:
            hour += 12
        if raw.hour == 12:
            self._after_noon = True
        elif raw.hour == 0:
            self._after_noon = False
        if hour == raw.hour:
            return raw
        return time(hour, raw.minute, raw.second)


def speed_upper_bound(label: str) -> float | None:
    """Upper end of a speed bin.

    ``15 - 19`` → 19, ``< 15`` → 15, and ``70 +`` → 75.
    """
    text = " ".join(str(label or "").split())
    less = re.fullmatch(r"<\s*(\d+(?:\.\d+)?)", text)
    if less:
        return float(Decimal(less.group(1)))
    plus = re.fullmatch(r"(\d+(?:\.\d+)?)\s*\+", text)
    if plus:
        return float(Decimal(plus.group(1)) + Decimal(5))
    span = re.fullmatch(r"(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)", text)
    if span:
        return float(Decimal(span.group(2)))
    return None


def _fhwa_columns(row: list[Any]) -> list[tuple[int, int]]:
    columns: list[tuple[int, int]] = []
    for index, cell in enumerate(row):
        base = _header_base(cell)
        if base.upper() in {"TOTAL", "TOTALS"}:
            continue
        match = _FHWA_COL_RE.match(base)
        if not match:
            continue
        number = int(match.group(1))
        if 1 <= number <= 15:
            columns.append((index, number))
    return columns


def _speed_columns(row: list[Any]) -> list[tuple[int, str, float]]:
    columns: list[tuple[int, str, float]] = []
    for index, cell in enumerate(row):
        base = _header_base(cell)
        if not _SPEED_BIN_RE.match(base):
            continue
        bound = speed_upper_bound(base)
        if bound is None:
            continue
        columns.append((index, base, bound))
    return columns


def _guess_time_column(rows: list[list[Any]]) -> int | None:
    best: int | None = None
    best_hits = 0
    width = max((len(row) for row in rows[:12]), default=0)
    for col in range(min(width, 5)):
        hits = 0
        for row in rows[:12]:
            cell = row[col] if col < len(row) else None
            if _parse_time_only(cell) is not None:
                hits += 1
        if hits > best_hits:
            best = col
            best_hits = hits
    return best if best_hits >= 2 else None


def _block_direction(rows: list[list[Any]]) -> str | None:
    for row in rows:
        for cell in row[:2]:
            token = _dir_token(cell)
            if token:
                return token
    return None


def _hourly_blocks(
    rows: list[list[Any]],
    time_col: int,
) -> list[list[tuple[time, list[Any]]]]:
    """Split raw hour rows into direction blocks, dropping totals and headers."""
    blocks: list[list[tuple[time, list[Any]]]] = []
    current: list[tuple[time, list[Any]]] = []

    def flush() -> None:
        nonlocal current
        if current:
            blocks.append(current)
            current = []

    for row in rows:
        if len(_speed_columns(row)) >= 2 or len(_fhwa_columns(row)) >= 2:
            flush()
            continue
        if _is_aggregate_row(row):
            flush()
            continue
        if not row or not any(str(cell or "").strip() for cell in row):
            flush()
            continue
        raw_time = _parse_time_only(row[time_col] if time_col < len(row) else None)
        if raw_time is None:
            continue
        current.append((raw_time, row))
    flush()
    return blocks


def _resolve_study_date(matrix: list[list[Any]], meta: StudyMetadata) -> date:
    if meta.study_date is not None:
        return meta.study_date.date()
    found = _study_date(matrix)
    if found is not None:
        meta.study_date = datetime.combine(found, time.min)
        return found
    today = date.today()
    meta.study_date = datetime.combine(today, time.min)
    return today


def _emit(
    *,
    ts: datetime,
    metric: str,
    value: Decimal,
    movement: str | None,
    worksheet: str,
    source_file: str,
    vehicle_class: str | None = None,
    fhwa_class_number: int | None = None,
    dimensions: dict[str, Any] | None = None,
) -> Observation:
    obs = Observation(
        obs_timestamp=ts,
        metric=metric,
        value=value,
        movement=movement,
        direction=movement,
        vehicle_class=vehicle_class,
        fhwa_class_number=fhwa_class_number,
        worksheet=worksheet,
        source_file=source_file,
        dimensions=dimensions or {},
    )
    sync_obs_movement(obs)
    return obs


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

    study_date = _resolve_study_date(matrix, meta)
    _fill_meta(matrix, meta, project_hint=project_hint, source_file=source_file)
    meta.interval_min = meta.interval_min or 60

    dir_idx = None
    for idx, row in enumerate(matrix):
        hits = sum(1 for cell in row if _dir_token(cell))
        if hits >= 2:
            dir_idx = idx
            break
    if dir_idx is None:
        return [], [f"Sheet '{sheet.name}': no directional headers for average daily volume"]

    dir_row = matrix[dir_idx]
    day_row = matrix[dir_idx - 1] if dir_idx else []
    dates = _column_dates(day_row, anchor=study_date)
    columns: list[tuple[int, str, date]] = []
    for col_idx, cell in enumerate(dir_row):
        movement = _dir_token(cell)
        if not movement:
            continue
        day = dates[col_idx] if col_idx < len(dates) else None
        if day is None:
            continue
        columns.append((col_idx, movement, day))
    if not columns:
        return [], [f"Sheet '{sheet.name}': no raw volume day columns"]

    time_col = _guess_time_column(matrix[dir_idx + 1 :])
    if time_col is None:
        time_col = 1
    clock = _HalfDayClock()
    observations: list[Observation] = []
    for row in matrix[dir_idx + 1 :]:
        if not row:
            continue
        if _is_aggregate_row(row):
            if observations:
                break
            continue
        raw_time = _parse_time_only(row[time_col] if time_col < len(row) else None)
        if raw_time is None:
            continue
        wall = clock.apply(raw_time)
        for col_idx, movement, day in columns:
            value = _dec(row[col_idx] if col_idx < len(row) else None)
            if not is_present_obs_value(value):
                continue
            observations.append(
                _emit(
                    ts=datetime.combine(day, wall),
                    metric="Volume Count",
                    value=value,
                    movement=movement,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
            )
    return observations, []


def extract_average_class_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> tuple[list[Observation], list[str]]:
    matrix = _sheet_matrix(sheet)
    if not _matrix_has(matrix, "classification count average"):
        return [], []

    header_idx = None
    columns: list[tuple[int, int]] = []
    for idx, row in enumerate(matrix):
        found = _fhwa_columns(row)
        if len(found) >= 2:
            header_idx = idx
            columns = found
            break
    if header_idx is None:
        return [], [f"Sheet '{sheet.name}': no FHWA class columns"]

    study_date = _resolve_study_date(matrix, meta)
    _fill_meta(matrix, meta, project_hint=project_hint, source_file=source_file)
    meta.interval_min = meta.interval_min or 60
    time_col = _guess_time_column(matrix[header_idx + 1 :])
    if time_col is None:
        time_col = 2

    warnings: list[str] = []
    observations: list[Observation] = []
    for block in _hourly_blocks(matrix[header_idx + 1 :], time_col):
        movement = _block_direction([row for _raw, row in block])
        if movement is None:
            warnings.append(f"Sheet '{sheet.name}': skipped a class block with no direction")
            continue
        clock = _HalfDayClock()
        for raw_time, row in block:
            wall = clock.apply(raw_time)
            ts = datetime.combine(study_date, wall)
            for col_idx, fhwa_number in columns:
                value = _dec(row[col_idx] if col_idx < len(row) else None)
                if not is_present_obs_value(value):
                    continue
                observations.append(
                    _emit(
                        ts=ts,
                        metric="Volume Count",
                        value=value,
                        movement=movement,
                        worksheet=sheet.name,
                        source_file=source_file,
                        vehicle_class=f"FHWA{fhwa_number}",
                        fhwa_class_number=fhwa_number,
                    )
                )
    return observations, warnings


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

    header_idx = None
    columns: list[tuple[int, str, float]] = []
    for idx, row in enumerate(matrix):
        found = _speed_columns(row)
        if len(found) >= 2:
            header_idx = idx
            columns = found
            break
    if header_idx is None:
        return [], [f"Sheet '{sheet.name}': no speed bins"]

    study_date = _resolve_study_date(matrix, meta)
    _fill_meta(matrix, meta, project_hint=project_hint, source_file=source_file)
    meta.interval_min = meta.interval_min or 60
    named_time = next((i for i, cell in enumerate(matrix[header_idx]) if norm_cell(cell) == "time"), None)
    time_col = named_time if named_time is not None else (_guess_time_column(matrix[header_idx + 1 :]) or 2)

    warnings: list[str] = []
    observations: list[Observation] = []
    for block in _hourly_blocks(matrix[header_idx + 1 :], time_col):
        movement = _block_direction([row for _raw, row in block])
        if movement is None:
            warnings.append(f"Sheet '{sheet.name}': skipped a speed block with no direction")
            continue
        clock = _HalfDayClock()
        for raw_time, row in block:
            wall = clock.apply(raw_time)
            ts = datetime.combine(study_date, wall)
            for col_idx, bin_label, bound in columns:
                value = _dec(row[col_idx] if col_idx < len(row) else None)
                if not is_present_obs_value(value):
                    continue
                observations.append(
                    _emit(
                        ts=ts,
                        metric="Speed Bin Count",
                        value=value,
                        movement=movement,
                        worksheet=sheet.name,
                        source_file=source_file,
                        dimensions={
                            "speed_bin": bin_label,
                            "speed_mph": bound,
                            "omit_vehicle_type": True,
                        },
                    )
                )
    return observations, warnings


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
        for sheet in workbook.sheets:
            anchor = _study_date(_sheet_matrix(sheet))
            if anchor is not None:
                meta.study_date = datetime.combine(anchor, time.min)
                break

        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            for extractor in (
                extract_average_volume_sheet,
                extract_average_class_sheet,
                extract_average_speed_sheet,
            ):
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
