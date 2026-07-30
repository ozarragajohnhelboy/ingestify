"""Louisiana Origin-Destination peds/bikes deliverables (NDS OD tab layout).

Typical workbook layout (``OD`` tab):
- Title ``Origin-Destination Study and Bus Association`` with city / date preamble
- Event rows grouped by origin zone (#001, #002, …)
- Each movement row records mode, count, entry timestamp, crossing details, and exit
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from app.count_data.lookups import movement_token_from_text, sync_obs_movement
from app.ingest.extractors.adapters.cod_form_utils import (
    label_value,
    matrix_contains_text,
    norm_cell,
    study_date_from_matrix,
)
from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code
from app.services.vehicle_type_constants import vehicle_type_code_from_label

_COL_ORIGIN_ZONE = 0
_COL_ORIGIN_LOCATION = 1
_COL_MODE = 2
_COL_COUNT = 3
_COL_ENTER_SIDE = 4
_COL_ORIGIN_PLACE = 5
_COL_ENTER_TIMESTAMP = 6
_COL_CROSS_ZONE = 7
_COL_CROSS_STREET = 8
_COL_CROSS_DIRECTION = 9
_COL_CROSS_TIME = 10
_COL_CROSS_LOCATION = 11
_COL_EXIT_TIME = 12
_COL_EXIT_SIDE = 13
_COL_DEST_PLACE = 14
_COL_NOTES = 15

_ZONE_RE = re.compile(r"^#(\d+)$", re.I)
_NO_MOVEMENTS = "no recorded movements"


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    matrix: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        matrix.append(list(sheet.headers))
    matrix.extend(list(row) for row in sheet.raw_rows or [])
    return matrix


def _cell(row: list[Any], idx: int) -> Any:
    return row[idx] if idx < len(row) else None


def _text(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def _zone_id(value: Any) -> str | None:
    text = _text(value)
    if not text:
        return None
    match = _ZONE_RE.match(text)
    if match:
        return f"{int(match.group(1)):03d}"
    return text


def _normalize_mode(mode: str) -> str:
    key = norm_cell(mode)
    if key in {"e bike", "ebike"}:
        return "Bike"
    if key in {"e scooter", "escooter"}:
        return "E Scooter"
    return mode.strip()


def _metric_for_mode(mode: str) -> str:
    key = norm_cell(_normalize_mode(mode))
    if "bike" in key:
        return "Bike Count"
    if "ped" in key:
        return "Pedestrian Count"
    if "scooter" in key:
        return "Scooter Count"
    return "Volume Count"


def _vehicle_class_for_mode(mode: str) -> str | None:
    return vehicle_type_code_from_label(_normalize_mode(mode))


def _combine_timestamp(study_date: date, raw: Any) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        if raw.year > 1971:
            return raw.replace(tzinfo=None) if raw.tzinfo else raw
        parsed_time = raw.time()
        return datetime.combine(study_date, parsed_time)
    if isinstance(raw, time):
        return datetime.combine(study_date, raw)
    parsed = _parse_ts(raw)
    if parsed is not None:
        if parsed.year > 1971:
            return parsed.replace(tzinfo=None) if parsed.tzinfo else parsed
        return datetime.combine(study_date, parsed.time())
    parsed_time = _parse_time_only(raw)
    if parsed_time is not None:
        return datetime.combine(study_date, parsed_time)
    return None


def _movement_for_row(row: list[Any]) -> str | None:
    for idx in (_COL_CROSS_DIRECTION, _COL_ENTER_SIDE, _COL_EXIT_SIDE):
        token = movement_token_from_text(_text(_cell(row, idx)))
        if token:
            return token
    return None


def _dimensions_for_row(
    *,
    origin_zone: str | None,
    origin_location: str | None,
    row: list[Any],
) -> dict[str, Any]:
    dims: dict[str, Any] = {}
    if origin_zone:
        dims["origin_zone"] = origin_zone
    if origin_location:
        dims["origin_location"] = origin_location
    mapping = {
        "enter_side": _COL_ENTER_SIDE,
        "origin_place": _COL_ORIGIN_PLACE,
        "cross_zone": _COL_CROSS_ZONE,
        "cross_street": _COL_CROSS_STREET,
        "cross_direction": _COL_CROSS_DIRECTION,
        "cross_location": _COL_CROSS_LOCATION,
        "exit_side": _COL_EXIT_SIDE,
        "destination_place": _COL_DEST_PLACE,
        "notes": _COL_NOTES,
    }
    for key, idx in mapping.items():
        value = _text(_cell(row, idx))
        if value:
            dims[key] = value
    return dims


def _headers_match_od_layout(headers: list[Any] | None) -> bool:
    if not headers:
        return False
    joined = " ".join(norm_cell(cell) for cell in headers)
    return (
        "origin zone" in joined
        and "pedestrian" in joined
        and "bikes" in joined
        and "timestamp when entered" in joined
    )


def sheet_has_la_od_layout(sheet: TableSheet) -> bool:
    matrix = _sheet_matrix(sheet)
    if not matrix_contains_text(matrix, "origin-destination"):
        return False
    if _headers_match_od_layout(sheet.headers):
        return True
    for row in matrix:
        if _headers_match_od_layout(row):
            return True
    return False


def _study_date_from_sheet(sheet: TableSheet, matrix: list[list[Any]]) -> date | None:
    from app.ingest.extractors.config_extractor import _study_date_from_preamble

    from_preamble = _study_date_from_preamble(sheet)
    if from_preamble:
        return from_preamble
    found = study_date_from_matrix(matrix)
    if found:
        return found
    for row in matrix[:20]:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed is not None and parsed.year > 1971:
                return parsed.date()
    return None


def extract_la_od_sheet(
    sheet: TableSheet,
    *,
    meta: StudyMetadata,
    source_file: str,
) -> tuple[list[Observation], list[str]]:
    if not sheet_has_la_od_layout(sheet):
        return [], []

    matrix = _sheet_matrix(sheet)
    study_date = _study_date_from_sheet(sheet, matrix)
    if study_date is None and meta.study_date is not None:
        study_date = meta.study_date.date()
    if study_date is None:
        return [], [f"Sheet '{sheet.name}': OD layout found but no resolvable study date"]

    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)
    if meta.city is None:
        meta.city = label_value(matrix, "city")

    observations: list[Observation] = []
    warnings: list[str] = []

    current_zone_id: str | None = None
    current_zone_location: str | None = None

    for row in sheet.raw_rows or []:
        cells = list(row or [])
        notes = norm_cell(_cell(cells, _COL_NOTES))
        if notes == _NO_MOVEMENTS:
            continue

        zone_raw = _text(_cell(cells, _COL_ORIGIN_ZONE))
        if zone_raw:
            current_zone_id = _zone_id(zone_raw) or zone_raw
            location = _text(_cell(cells, _COL_ORIGIN_LOCATION))
            if location:
                current_zone_location = location

        mode = _text(_cell(cells, _COL_MODE))
        count = _dec(_cell(cells, _COL_COUNT))
        if not mode or not is_present_obs_value(count):
            continue

        ts = _combine_timestamp(study_date, _cell(cells, _COL_ENTER_TIMESTAMP))
        if ts is None:
            warnings.append(
                f"Sheet '{sheet.name}': skipped movement with mode '{mode}' because entry timestamp is missing"
            )
            continue

        movement = _movement_for_row(cells)
        normalized_mode = _normalize_mode(mode)
        vehicle_class = _vehicle_class_for_mode(mode) or normalized_mode
        segment = current_zone_location or current_zone_id
        obs = Observation(
            obs_timestamp=ts,
            metric=_metric_for_mode(mode),
            value=count,
            movement=movement,
            direction=movement,
            vehicle_class=vehicle_class,
            segment=segment,
            worksheet=sheet.name,
            source_file=source_file,
            dimensions=_dimensions_for_row(
                origin_zone=current_zone_id,
                origin_location=current_zone_location,
                row=cells,
            ),
        )
        sync_obs_movement(obs)
        observations.append(obs)

    return observations, warnings


class LaOdPedsBikesAdapter:
    """Louisiana Origin-Destination peds/bikes event counts (OD tab)."""

    id = "la_od_peds_bikes"
    deliverable_type = "Bikes and Peds"
    priority = 87
    min_confidence = 0.55

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        hits = sum(1 for sheet in workbook.sheets if sheet_has_la_od_layout(sheet))
        if hits == 0:
            return 0.0
        return 0.9 if hits >= 1 else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint),
            source_file=source_file,
        )
        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            sheet_obs, sheet_warnings = extract_la_od_sheet(
                sheet,
                meta=meta,
                source_file=source_file,
            )
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)
            warnings.extend(sheet_warnings)

        if not observations:
            raise ValueError(f"{self.id}: no observations produced for {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format="excel",
            extractor_id=self.id,
            warnings=warnings,
        )
