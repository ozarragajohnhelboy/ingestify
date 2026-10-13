"""Louisiana Origin-Destination peds/bikes deliverables (NDS OD tab layout).

Typical workbook layout (``OD`` tab):
- Title ``Origin-Destination Study and Bus Association`` with city / date preamble
- Event rows grouped by origin zone (#001, #002, …)
- Each movement row records mode, count, entry timestamp, crossing details, and exit
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.count_data.lookups import leg_cardinal_token, movement_token_from_text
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


def _movement_for_trip(*, crossing: str | None) -> str | None:
    """Use only the deliverable's Movement/Crossing Direction cell — never invent."""
    return movement_token_from_text(crossing)


_EVENT_COLUMN_KEYS = (
    "mode",
    "count",
    "enter_side",
    "origin_place",
    "enter_timestamp",
    "cross_zone",
    "cross_street",
    "cross_direction",
    "cross_time",
    "cross_location",
    "exit_time",
    "exit_side",
    "dest_place",
    "notes",
)

_DIMENSION_COLUMN_KEYS = {
    "enter_side": "enter_side",
    "origin_place": "origin_place",
    "cross_zone": "cross_zone",
    "cross_street": "cross_street",
    "cross_direction": "cross_direction",
    "cross_location": "cross_location",
    "exit_side": "exit_side",
    "dest_place": "destination_place",
    "notes": "notes",
}


def _norm_header(value: Any) -> str:
    return " ".join(norm_cell(value).replace("/", " ").split())


def _default_od_columns() -> dict[str, int]:
    return {
        "origin_zone": _COL_ORIGIN_ZONE,
        "origin_location": _COL_ORIGIN_LOCATION,
        "mode": _COL_MODE,
        "count": _COL_COUNT,
        "enter_side": _COL_ENTER_SIDE,
        "origin_place": _COL_ORIGIN_PLACE,
        "enter_timestamp": _COL_ENTER_TIMESTAMP,
        "cross_zone": _COL_CROSS_ZONE,
        "cross_street": _COL_CROSS_STREET,
        "cross_direction": _COL_CROSS_DIRECTION,
        "cross_time": _COL_CROSS_TIME,
        "cross_location": _COL_CROSS_LOCATION,
        "exit_time": _COL_EXIT_TIME,
        "exit_side": _COL_EXIT_SIDE,
        "dest_place": _COL_DEST_PLACE,
        "notes": _COL_NOTES,
    }


def _match_od_column(key: str, text: str) -> bool:
    if key == "notes":
        return text == "notes" or text.startswith("notes ")
    if key == "count":
        return "# of pedestrian" in text or (text.startswith("#") and "pedestrian" in text and "zone" not in text)
    if key == "mode":
        return (
            "pedestrian" in text
            and "bike" in text
            and "#" not in text
            and "place" not in text
            and "entered" not in text
            and "exited" not in text
        )
    if key == "origin_location":
        return "street" in text
    if key == "origin_zone":
        return "origin zone" in text or ("location#" in text and "street" not in text)
    if key == "enter_side":
        return "side of zone" in text or ("side" in text and "entered" in text and "place" not in text)
    if key == "origin_place":
        return "origin place" in text
    if key == "enter_timestamp":
        return "timestamp" in text and "entered" in text
    if key == "cross_zone":
        return "crossing to other" in text or ("zone#" in text and "cross" in text)
    if key == "cross_street":
        return "yes/no" in text or "crossing the street" in text
    if key == "cross_direction":
        return "crossing direction" in text or text.startswith("movement")
    if key == "cross_location":
        return "midblock" in text or "driveway" in text or ("intersection" in text and "cross" in text)
    if key == "exit_time":
        return "exit time" in text
    if key == "exit_side":
        return "side of exit" in text
    if key == "dest_place":
        return "destination" in text
    if key == "cross_time":
        return text == "crossing time" or text.startswith("crossing time")
    return False


# More specific headers first so "Crossing Time" is not claimed by a broader crossing column.
_OD_COLUMN_MATCH_ORDER = (
    "notes",
    "count",
    "mode",
    "origin_location",
    "origin_zone",
    "enter_side",
    "origin_place",
    "enter_timestamp",
    "cross_zone",
    "cross_street",
    "cross_direction",
    "cross_location",
    "exit_time",
    "exit_side",
    "dest_place",
    "cross_time",
)


def resolve_od_columns(headers: list[Any] | None) -> dict[str, int]:
    """Map OD fields from header text.

    V2 workbooks insert ``Total Volume (Exposure)`` before the street column.
    Fixed indexes then treat the street name as the pedestrian/bike class.
    """
    defaults = _default_od_columns()
    if not headers or not _headers_match_od_layout(headers):
        return defaults
    found: dict[str, int] = {}
    used: set[int] = set()
    normalized = [_norm_header(cell) for cell in headers]
    for key in _OD_COLUMN_MATCH_ORDER:
        for idx, text in enumerate(normalized):
            if idx in used or not text:
                continue
            if _match_od_column(key, text):
                found[key] = idx
                used.add(idx)
                break
    if "mode" not in found or "count" not in found:
        return defaults
    if "notes" not in found:
        # V2 leaves the Notes header blank; the reader labels that column "col".
        for idx in range(len(normalized) - 1, -1, -1):
            label = normalized[idx]
            if label in {"", "col"} or label.startswith("col_"):
                found["notes"] = idx
                break
            if label:
                break
    return found


def _column_value(row: list[Any], columns: dict[str, int], key: str) -> Any:
    idx = columns.get(key)
    if idx is None:
        return None
    return _cell(row, idx)


def _row_has_event_data(row: list[Any], columns: dict[str, int]) -> bool:
    """True when the row carries event/tracking cells beyond zone context headers."""
    for key in _EVENT_COLUMN_KEYS:
        if _column_value(row, columns, key) not in (None, ""):
            return True
    return False


def _row_timestamp(study_date: date, row: list[Any], columns: dict[str, int]) -> datetime | None:
    """Prefer enter time, then crossing / exit times used on incomplete OD legs."""
    for key in ("enter_timestamp", "cross_time", "exit_time"):
        ts = _combine_timestamp(study_date, _column_value(row, columns, key))
        if ts is not None:
            return ts
    return None


def _dimensions_for_row(
    *,
    origin_zone: str | None,
    origin_location: str | None,
    row: list[Any],
    columns: dict[str, int],
    incomplete: bool = False,
) -> dict[str, Any]:
    dims: dict[str, Any] = {
        # Keep entry/exit/movement exactly as on the sheet at plot time.
        "exact_od_legs": True,
    }
    if origin_zone:
        dims["origin_zone"] = origin_zone
    if origin_location:
        dims["origin_location"] = origin_location
    if incomplete:
        dims["incomplete"] = True
    for key, dim_key in _DIMENSION_COLUMN_KEYS.items():
        value = _text(_column_value(row, columns, key))
        if value:
            dims[dim_key] = value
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


def _od_header_cells(sheet: TableSheet, matrix: list[list[Any]]) -> list[Any]:
    if _headers_match_od_layout(sheet.headers):
        return list(sheet.headers)
    for row in matrix:
        if _headers_match_od_layout(row):
            return list(row)
    return list(sheet.headers or [])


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

    columns = resolve_od_columns(_od_header_cells(sheet, matrix))
    observations: list[Observation] = []
    warnings: list[str] = []

    current_zone_id: str | None = None
    current_zone_location: str | None = None

    for row in sheet.raw_rows or []:
        cells = list(row or [])

        zone_raw = _text(_column_value(cells, columns, "origin_zone"))
        if zone_raw:
            current_zone_id = _zone_id(zone_raw) or zone_raw
            location = _text(_column_value(cells, columns, "origin_location"))
            if location:
                current_zone_location = location

        notes = norm_cell(_column_value(cells, columns, "notes"))
        is_no_movements = notes == _NO_MOVEMENTS
        if not is_no_movements and not _row_has_event_data(cells, columns):
            continue

        mode = _text(_column_value(cells, columns, "mode"))
        count = _dec(_column_value(cells, columns, "count"))
        is_primary = bool(mode and is_present_obs_value(count))

        ts = _row_timestamp(study_date, cells, columns)
        if ts is None:
            if is_no_movements or zone_raw:
                ts = datetime.combine(study_date, time.min)
            else:
                warnings.append(
                    f"Sheet '{sheet.name}': skipped incomplete OD row because no timestamp was found"
                )
                continue

        crossing = _text(_column_value(cells, columns, "cross_direction"))
        entry_name = leg_cardinal_token(_text(_column_value(cells, columns, "enter_side")))
        exit_name = leg_cardinal_token(_text(_column_value(cells, columns, "exit_side")))
        segment = current_zone_location or current_zone_id

        if is_primary:
            normalized_mode = _normalize_mode(mode)
            vehicle_class = _vehicle_class_for_mode(mode) or normalized_mode
            observations.append(
                Observation(
                    obs_timestamp=ts,
                    metric=_metric_for_mode(mode),
                    value=count,
                    direction=crossing,
                    vehicle_class=vehicle_class,
                    segment=segment,
                    entry_name=entry_name,
                    exit_name=exit_name,
                    worksheet=sheet.name,
                    source_file=source_file,
                    dimensions=_dimensions_for_row(
                        origin_zone=current_zone_id,
                        origin_location=current_zone_location,
                        row=cells,
                        columns=columns,
                    ),
                )
            )
            continue

        # Incomplete rows: keep whatever the sheet has (null movement/type/count OK).
        if is_no_movements:
            metric = "Volume Count"
            vehicle_class = None
        elif mode:
            metric = _metric_for_mode(mode)
            vehicle_class = _vehicle_class_for_mode(mode) or _normalize_mode(mode)
        else:
            metric = "Volume Count"
            vehicle_class = None

        observations.append(
            Observation(
                obs_timestamp=ts,
                metric=metric,
                value=count if is_present_obs_value(count) else (Decimal(0) if is_no_movements else None),
                direction=crossing,
                vehicle_class=vehicle_class,
                segment=segment,
                entry_name=entry_name,
                exit_name=exit_name,
                worksheet=sheet.name,
                source_file=source_file,
                dimensions=_dimensions_for_row(
                    origin_zone=current_zone_id,
                    origin_location=current_zone_location,
                    row=cells,
                    columns=columns,
                    incomplete=True,
                ),
            )
        )

    for obs in observations:
        # Movement only when the sheet's crossing-direction column has a value.
        obs.movement = _movement_for_trip(crossing=obs.direction)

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
