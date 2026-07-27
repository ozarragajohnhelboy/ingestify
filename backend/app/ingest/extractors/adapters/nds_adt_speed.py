"""NDS ADT Speed/Class/Volume template.

Workbook layout (New Speed / Class templates):
- SPD*: multi-row speed-bin headers per direction + HOURLY / 15-MINUTE BREAKDOWN
- CLS*: FHWA #1..#13 class headers per direction + HOURLY / 15-MINUTE BREAKDOWN
- VOL*: 15-Minutes Interval NB/SB/EB/WB (+ derivable Hourly / Daily Totals)
- MPH: hidden per-vehicle raw speeds / percentiles (derived / source detail)

We persist only the 15-minute main tables so hourly/stats/MPH can be rebuilt later.
Speed-bin column labels are built dynamically from the numeric bound rows.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from app.count_data.lookups import (
    is_aggregate_movement_label,
    movement_token_from_text,
    sync_obs_movement,
)
from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code

_DIR_LABELS = {
    "EASTBOUND": "EB",
    "WESTBOUND": "WB",
    "NORTHBOUND": "NB",
    "SOUTHBOUND": "SB",
    "EB": "EB",
    "WB": "WB",
    "NB": "NB",
    "SB": "SB",
}
_DIR_HEADERS = set(_DIR_LABELS)
_VOLUME_DIRS = ("NB", "SB", "EB", "WB")
_STOP_SPEED_ROW = re.compile(
    r"^(totals?|% of totals?|statistics|peak hour|peak volume|direction|percentiles)\b",
    re.I,
)
_HOURLY_LABEL = re.compile(r"hourly", re.I)
_FIFTEEN_LABEL = re.compile(r"15[\s\-]*minute", re.I)
_HASH_CLASS_RE = re.compile(r"^#\s*(\d{1,2})(?:_\d+)?$", re.I)
_PROJECT_RE = re.compile(r"(?:[A-Za-z]+)?(\d{2})[_-](\d{6})(?:[_-](\d{1,4}))?", re.I)
_HEADER_SUFFIX_RE = re.compile(r"_\d+$")
_KIND_HEADERS = {
    "SPEED": "speed",
    "VOLUME": "volume",
    "CLASSIFICATION": "class",
}


def _header_token(value: Any) -> str:
    """Normalize reader-deduped headers (TIME_1 → TIME, NB_2 → NB)."""
    text = _norm_upper(value)
    return _HEADER_SUFFIX_RE.sub("", text)


def _cells(row: list[Any]) -> list[Any]:
    return list(row or [])


def _norm(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _norm_upper(value: Any) -> str:
    return _norm(value).upper()


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _sheet_kind(sheet: TableSheet) -> str | None:
    name = _norm_upper(sheet.name)
    if name.startswith("MPH") or name == "MPH":
        return "mph"
    matrix = _sheet_matrix(sheet)
    for row in matrix[:12]:
        cells = [_norm_upper(c) for c in row if _norm(c)]
        if not cells:
            continue
        head = cells[0]
        for label, kind in _KIND_HEADERS.items():
            if head == label or head.startswith(label):
                return kind
    if name.startswith("SPD") or "SPEED" in name:
        return "speed"
    if name.startswith("CLS") or "CLASS" in name:
        return "class"
    if name.startswith("VOL") or "VOLUME" in name:
        return "volume"
    return None


def _study_date(matrix: list[list[Any]]) -> date | None:
    for row in matrix[:20]:
        cells = _cells(row)
        for idx, cell in enumerate(cells):
            if _norm_upper(cell).rstrip(":") != "DATE":
                continue
            for value in cells[idx + 1 : idx + 4]:
                parsed = _parse_ts(value)
                if parsed is not None and parsed.year > 1971:
                    return parsed.date()
    for row in matrix[:20]:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971 and parsed.time() == time.min:
                return parsed.date()
    return None


def _project_from_matrix(matrix: list[list[Any]], *, filename: str, project_hint: str | None) -> str | None:
    hint = parse_project_code(project_hint) or parse_project_code(filename)
    for row in matrix[:20]:
        cells = _cells(row)
        for idx, cell in enumerate(cells):
            label = _norm_upper(cell).rstrip(":")
            if label not in {"PROJECT #", "PROJECT#", "PROJECT ID", "PROJECT"}:
                continue
            for value in cells[idx + 1 : idx + 3]:
                text = _norm(value)
                if not text:
                    continue
                match = _PROJECT_RE.search(text.replace(" ", ""))
                if match:
                    yy, body, loc = match.groups()
                    code = f"{yy}-{body}"
                    return parse_project_code(f"{code}-{loc}" if loc else code) or code
                parsed = parse_project_code(text)
                if parsed and re.search(r"^\d{2}-\d{6}", parsed):
                    return parsed
    return hint


def _location_from_matrix(matrix: list[list[Any]]) -> str | None:
    for row in matrix[1:8]:
        cells = [_norm(c) for c in row if _norm(c)]
        if not cells:
            continue
        head = cells[0].upper()
        if head in {"SPEED", "VOLUME", "CLASSIFICATION", "PREPARED BY NATIONAL DATA & SURVEYING SERVICES"}:
            continue
        if head.startswith("DAY") or head.startswith("DATE") or head.startswith("CITY"):
            continue
        if len(cells[0]) >= 8:
            return cells[0]
    return None


def _as_number(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    text = _norm(value).replace(",", "")
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _bin_label(lower: Any, upper: Any) -> str | None:
    lo = _as_number(lower)
    hi = _as_number(upper)
    if lo is None or hi is None:
        return None
    lo_i, hi_i = int(lo), int(hi)
    if hi_i >= 99:
        return f"{lo_i}+"
    return f"{lo_i}-{hi_i}"


def _direction_token(label: Any) -> str | None:
    key = _norm_upper(label)
    if not key or is_aggregate_movement_label(key):
        return None
    if key in _DIR_LABELS:
        return _DIR_LABELS[key]
    return movement_token_from_text(key)


def _find_speed_layout(matrix: list[list[Any]]) -> dict[str, Any] | None:
    for idx, row in enumerate(matrix[:40]):
        cells = [_norm_upper(c) for c in row]
        dir_hits = [c for c in cells if c in _DIR_HEADERS]
        if len(dir_hits) < 1:
            continue
        # Bound rows: prefer two numeric rows immediately below the direction labels.
        lower_idx = idx + 1
        upper_idx = idx + 2
        if upper_idx >= len(matrix):
            continue
        lower = matrix[lower_idx]
        upper = matrix[upper_idx]
        numeric_cols = 0
        for col in range(min(len(lower), len(upper))):
            if _bin_label(lower[col] if col < len(lower) else None, upper[col] if col < len(upper) else None):
                numeric_cols += 1
        if numeric_cols < 3:
            continue

        columns: list[tuple[int, str, str]] = []
        active_dir: str | None = None
        width = max(len(row), len(lower), len(upper))
        for col in range(width):
            label = _norm_upper(row[col] if col < len(row) else None)
            if label in _DIR_HEADERS:
                active_dir = _direction_token(label)
            elif label in {"TOTAL", "TOTALS"} or is_aggregate_movement_label(label):
                active_dir = None
                continue
            elif label in {"TIME"}:
                continue
            if not active_dir:
                continue
            # Reader fills merged cells with col_1/col_2 placeholders — still bins.
            if label.startswith("COL"):
                pass
            bin_name = _bin_label(
                lower[col] if col < len(lower) else None,
                upper[col] if col < len(upper) else None,
            )
            if not bin_name:
                continue
            columns.append((col, active_dir, bin_name))
        if columns:
            return {"header_idx": idx, "bound_upper_idx": upper_idx, "columns": columns}
    return None


def _row_time(row: list[Any]) -> time | None:
    for cell in row[:4]:
        parsed = _parse_time_only(cell)
        if parsed is not None:
            return parsed
    return None


def _extract_speed_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    matrix = _sheet_matrix(sheet)
    layout = _find_speed_layout(matrix)
    if not layout:
        return []

    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    columns: list[tuple[int, str, str]] = layout["columns"]
    observations: list[Observation] = []
    in_fifteen = False

    for row in matrix[layout["bound_upper_idx"] + 1 :]:
        first = _norm(row[0] if row else "")
        first_u = first.upper()
        if _FIFTEEN_LABEL.search(first):
            in_fifteen = True
        if _HOURLY_LABEL.search(first):
            in_fifteen = False
            continue
        if _STOP_SPEED_ROW.match(first_u):
            in_fifteen = False
            continue
        if not in_fifteen:
            continue

        t = _row_time(row)
        if t is None:
            continue
        ts = datetime.combine(study_date, t)
        for col_idx, direction, bin_name in columns:
            raw = row[col_idx] if col_idx < len(row) else None
            value = _dec(raw)
            if not is_present_obs_value(value):
                continue
            obs = Observation(
                obs_timestamp=ts,
                metric="Speed Bin Count",
                value=value,
                direction=direction,
                movement=direction,
                vehicle_class=bin_name,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations


def _find_class_layout(matrix: list[list[Any]]) -> dict[str, Any] | None:
    """Direction headers + FHWA #1..#13 class columns (NDS CLASSIFICATION template)."""
    for idx, row in enumerate(matrix[:40]):
        cells = [_norm_upper(c) for c in row]
        dir_hits = [c for c in cells if c in _DIR_HEADERS]
        if len(dir_hits) < 1:
            continue
        class_idx = idx + 1
        if class_idx >= len(matrix):
            continue
        class_row = matrix[class_idx]
        columns: list[tuple[int, str, str, int]] = []
        active_dir: str | None = None
        width = max(len(row), len(class_row))
        for col in range(width):
            label = _norm_upper(row[col] if col < len(row) else None)
            if label in _DIR_HEADERS:
                active_dir = _direction_token(label)
            elif label in {"TOTAL", "TOTALS"} or is_aggregate_movement_label(label):
                active_dir = None
                continue
            elif label in {"TIME"}:
                continue
            if not active_dir:
                continue
            match = _HASH_CLASS_RE.match(_norm(class_row[col] if col < len(class_row) else None))
            if not match:
                continue
            number = int(match.group(1))
            if not 1 <= number <= 15:
                continue
            columns.append((col, active_dir, f"FHWA{number}", number))
        if len(columns) >= 3:
            return {"header_idx": idx, "class_row_idx": class_idx, "columns": columns}
    return None


def _extract_class_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    matrix = _sheet_matrix(sheet)
    layout = _find_class_layout(matrix)
    if not layout:
        return []

    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    columns: list[tuple[int, str, str, int]] = layout["columns"]
    observations: list[Observation] = []
    in_fifteen = False

    for row in matrix[layout["class_row_idx"] + 1 :]:
        first = _norm(row[0] if row else "")
        first_u = first.upper()
        if _FIFTEEN_LABEL.search(first):
            in_fifteen = True
        if _HOURLY_LABEL.search(first):
            in_fifteen = False
            continue
        if _STOP_SPEED_ROW.match(first_u):
            in_fifteen = False
            continue
        if not in_fifteen:
            continue

        t = _row_time(row)
        if t is None:
            continue
        ts = datetime.combine(study_date, t)
        for col_idx, direction, class_name, fhwa_number in columns:
            raw = row[col_idx] if col_idx < len(row) else None
            value = _dec(raw)
            if not is_present_obs_value(value):
                continue
            obs = Observation(
                obs_timestamp=ts,
                metric="Volume Count",
                value=value,
                direction=direction,
                movement=direction,
                vehicle_class=class_name,
                fhwa_class_number=fhwa_number,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations


def _find_volume_header(matrix: list[list[Any]]) -> tuple[int, list[tuple[int, str]]] | None:
    for idx, row in enumerate(matrix):
        cells = [_header_token(c) for c in row]
        if "TIME" not in cells:
            continue
        mapped: list[tuple[int, str]] = []
        i = 0
        while i < len(cells):
            if cells[i] != "TIME":
                i += 1
                continue
            # 15-min groups put NB/SB/EB/WB immediately after TIME.
            # Hourly groups insert a blank / end-time column before directions.
            next_cell = cells[i + 1] if i + 1 < len(cells) else ""
            if next_cell not in _VOLUME_DIRS:
                i += 1
                continue
            for j in range(i + 1, min(i + 6, len(cells))):
                token = cells[j]
                if token in _VOLUME_DIRS:
                    mapped.append((j, token))
                elif token in {"TOTAL", "TOTALS"}:
                    break
                elif token:
                    break
            i += 1
        if mapped:
            return idx, mapped
    return None


def _volume_section_is_fifteen(matrix: list[list[Any]], header_idx: int) -> bool:
    for row in matrix[max(0, header_idx - 5) : header_idx + 1]:
        text = " ".join(_norm(c) for c in row if _norm(c))
        if _FIFTEEN_LABEL.search(text):
            return True
        if _HOURLY_LABEL.search(text) and "15" not in text.upper():
            return False
    return True


def _extract_volume_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
    project_hint: str | None,
) -> list[Observation]:
    matrix = _sheet_matrix(sheet)
    found = _find_volume_header(matrix)
    if not found:
        return []
    header_idx, columns = found
    if not _volume_section_is_fifteen(matrix, header_idx):
        return []

    study_date = _study_date(matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return []
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.project_id is None:
        meta.project_id = _project_from_matrix(matrix, filename=source_file, project_hint=project_hint)
    if meta.location_on is None:
        meta.location_on = _location_from_matrix(matrix)
    meta.interval_min = 15

    observations: list[Observation] = []
    for row in matrix[header_idx + 1 :]:
        first = _norm_upper(row[0] if row else "")
        if not first:
            # still may have PM block times in later columns
            pass
        if first.startswith("DAILY") or _HOURLY_LABEL.search(first) or first.startswith("AM PERIOD"):
            break
        if _STOP_SPEED_ROW.match(first):
            break

        # Collect distinct time slots present in 15-min TIME columns only.
        # Columns list already excludes TOTAL / hourly dirs.
        # Each TIME group starts at TIME and dirs follow; we evaluate each mapped col
        # against the nearest preceding TIME cell in the same group.
        time_by_group: dict[int, time | None] = {}
        current_time: time | None = None
        group_id = -1
        header_cells = [_header_token(c) for c in matrix[header_idx]]
        for col_idx, cell in enumerate(row):
            if col_idx < len(header_cells) and header_cells[col_idx] == "TIME":
                group_id += 1
                current_time = _parse_time_only(cell)
                time_by_group[group_id] = current_time

        # Rebuild group membership for mapped direction columns.
        group_of_col: dict[int, int] = {}
        group_id = -1
        for col_idx, label in enumerate(header_cells):
            if label == "TIME":
                group_id += 1
            elif label in _VOLUME_DIRS and group_id >= 0:
                group_of_col[col_idx] = group_id

        for col_idx, direction in columns:
            gid = group_of_col.get(col_idx)
            if gid is None:
                continue
            t = time_by_group.get(gid)
            if t is None:
                continue
            # Hourly block times are often strings like "00:00" with a second bound column;
            # 15-min values are true time cells. If this TIME cell looks like an hour label
            # pair (no minutes other than :00 only AND neighboring header isn't NB...), skip.
            value = _dec(row[col_idx] if col_idx < len(row) else None)
            if not is_present_obs_value(value):
                continue
            ts = datetime.combine(study_date, t)
            obs = Observation(
                obs_timestamp=ts,
                metric="Volume Count",
                value=value,
                direction=direction,
                movement=direction,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
    return observations


def _volume_sheet_is_nds_fifteen(sheet: TableSheet) -> bool:
    """True when a VOLUME sheet has the NDS 15-minute TIME / NB-SB-EB-WB layout."""
    matrix = _sheet_matrix(sheet)
    if not any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row if _norm(c)):
        return False
    found = _find_volume_header(matrix)
    if not found:
        return False
    return _volume_section_is_fifteen(matrix, found[0])


def _class_sheet_is_nds_fifteen(sheet: TableSheet) -> bool:
    """True when a CLASSIFICATION sheet has FHWA bins + 15-MINUTE BREAKDOWN."""
    matrix = _sheet_matrix(sheet)
    if not _find_class_layout(matrix):
        return False
    return any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c))


class NdsAdtSpeedAdapter:
    """NDS ADT Speed/Class/Volume template: 15-min SPD/CLS bins + 15-min VOL only.

    Owns standalone NDS VOLUME and CLASSIFICATION workbooks as well. Hourly /
    daily / statistics blocks are skipped so only the lowest available
    granularity is kept.
    """

    id = "nds_adt_speed"
    deliverable_type = "ATR Speed"
    priority = 96
    min_confidence = 0.55

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"excel", "xls"}:
            return 0.0
        kinds = {_sheet_kind(sheet) for sheet in workbook.sheets}
        if "speed" in kinds and "volume" in kinds:
            return 0.95
        if "class" in kinds and "volume" in kinds:
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) == "class" and _class_sheet_is_nds_fifteen(sheet):
                    return 0.94
        if "speed" in kinds:
            # SPD alone with 15-minute breakdown
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) != "speed":
                    continue
                matrix = _sheet_matrix(sheet)
                if any(_FIFTEEN_LABEL.search(_norm(c)) for row in matrix for c in row[:3] if _norm(c)):
                    if _find_speed_layout(matrix):
                        return 0.9
        if "class" in kinds:
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) == "class" and _class_sheet_is_nds_fifteen(sheet):
                    return 0.93
        if "volume" in kinds:
            # Standalone VOL report: prefer 15-min over side-by-side hourly block
            for sheet in workbook.sheets:
                if _sheet_kind(sheet) == "volume" and _volume_sheet_is_nds_fifteen(sheet):
                    return 0.92
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        kinds = {_sheet_kind(sheet) for sheet in workbook.sheets}
        deliverable = "ATR Speed" if "speed" in kinds else "ATR Volume"
        meta = StudyMetadata(
            deliverable_type=deliverable,
            source_file=source_file,
            project_id=parse_project_code(project_hint),
            interval_min=15,
        )
        observations: list[Observation] = []
        sheets_used: list[str] = []
        warnings: list[str] = []

        for sheet in workbook.sheets:
            kind = _sheet_kind(sheet)
            if kind == "mph":
                warnings.append(f"Sheet '{sheet.name}': skipped raw MPH / derived percentile detail")
                continue
            if kind == "speed":
                sheet_obs = _extract_speed_sheet(
                    sheet, meta=meta, source_file=source_file, project_hint=project_hint
                )
            elif kind == "class":
                sheet_obs = _extract_class_sheet(
                    sheet, meta=meta, source_file=source_file, project_hint=project_hint
                )
            elif kind == "volume":
                sheet_obs = _extract_volume_sheet(
                    sheet, meta=meta, source_file=source_file, project_hint=project_hint
                )
            else:
                continue
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)

        if not observations:
            raise ValueError(f"{self.id}: no 15-minute SPD/CLS/VOL observations in {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        meta.extras["workbook_sheets"] = [s.name for s in workbook.sheets]
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
            warnings=warnings,
        )
