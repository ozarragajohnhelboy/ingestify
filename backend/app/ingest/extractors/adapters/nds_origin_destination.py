"""NDS Origin-Destination bikes/peds studies (one tracked trip per row block).

Layout (single "OD" sheet):
- Preamble with City / Date, then a header row with Origin / Tracking / Destination groups
- A trip starts on the row carrying "Pedestrian / Bikes" + "# of Pedestrian / Bikes"
  and continues on the following rows that only track zone-to-zone crossings
- Direction lives in three columns: the side the trip entered the origin zone,
  the crossing direction, and the side it exited from — the exit side often only
  appears on the last row of the block.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from pathlib import Path
from typing import Any

from app.bt.bt_movement_columns import PEDS_MOVEMENT_COLUMNS
from app.bt.bt_parse import parse_location_index
from app.count_data.lookups import leg_cardinal_token, movement_token_from_text
from app.ingest.extractors.config_extractor import (
    _parse_time_only,
    _study_date_from_preamble,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.numeric import is_present_obs_value, parse_decimal
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code
from app.services.vehicle_type_constants import vehicle_type_code_from_label

_EXIT_SIDE_TO_BOUND = {"N": "NB", "S": "SB", "E": "EB", "W": "WB"}
_ZONE_RE = re.compile(r"#?\s*(\d+)")


def _norm_header(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("\n", " ")).strip().lower()


def _find_header(headers: list[str], *, equals: str | None = None, contains: str | None = None) -> str | None:
    for header in headers:
        key = _norm_header(header)
        if not key:
            continue
        if equals is not None and key == equals:
            return header
        if contains is not None and contains in key:
            return header
    return None


def _resolve_columns(sheet: TableSheet) -> dict[str, str] | None:
    headers = list(sheet.headers or [])
    mode = _find_header(headers, equals="pedestrian / bikes")
    count = _find_header(headers, contains="# of pedestrian")
    entry_side = _find_header(headers, contains="side of zone")
    exit_side = _find_header(headers, contains="side of exit")
    if not (mode and count and entry_side and exit_side):
        return None
    columns = {
        "mode": mode,
        "count": count,
        "entry_side": entry_side,
        "exit_side": exit_side,
    }
    optional = {
        "zone": _find_header(headers, contains="origin zone#"),
        "entry_time": _find_header(headers, contains="timestamp when entered"),
        "crossing": _find_header(headers, contains="crossing direction"),
        "street": _find_header(headers, contains="street details"),
    }
    columns.update({k: v for k, v in optional.items() if v})
    return columns


def _preamble_city(sheet: TableSheet) -> str | None:
    for row in sheet.preamble_rows or []:
        cells = list(row)
        for idx, cell in enumerate(cells):
            if _norm_header(cell).rstrip(":") != "city":
                continue
            for value in cells[idx + 1 :]:
                text = str(value or "").strip()
                if text:
                    return text
    return None


def _metric_for(vehicle_code: str | None, mode: str) -> str:
    label = f"{vehicle_code or ''} {mode}".upper()
    if "PED" in label:
        return "Pedestrian Count"
    if "BIKE" in label:
        return "Bike Count"
    return "Volume Count"


def _movement_for(*, crossing: str | None, entry: str | None, exit_: str | None) -> str | None:
    """Prefer the recorded crossing direction, else describe entry → exit."""
    token = movement_token_from_text(crossing)
    if token:
        return token
    if entry and exit_:
        peds_code = f"{entry}{exit_}B"
        if peds_code in PEDS_MOVEMENT_COLUMNS:
            return peds_code
        return f"{entry}-{exit_}"
    if exit_:
        return _EXIT_SIDE_TO_BOUND.get(exit_)
    if entry:
        return _EXIT_SIDE_TO_BOUND.get(entry)
    return None


class NdsOriginDestinationAdapter:
    """Origin-Destination tracking sheets: direction comes from entry/exit sides."""

    id = "nds_origin_destination"
    deliverable_type = "Bikes and Peds"
    priority = 94
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"excel", "xls"}:
            return 0.0
        for sheet in workbook.sheets:
            if _resolve_columns(sheet):
                return 0.95
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint or source_file),
            source_file=source_file,
        )
        observations: list[Observation] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            columns = _resolve_columns(sheet)
            if not columns:
                continue
            sheet_obs = self._extract_sheet(
                sheet, columns=columns, meta=meta, source_file=source_file
            )
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)

        if not observations:
            raise ValueError(f"{self.id}: no tracked trips found in {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
        )

    def _extract_sheet(
        self,
        sheet: TableSheet,
        *,
        columns: dict[str, str],
        meta: StudyMetadata,
        source_file: str,
    ) -> list[Observation]:
        study_date = _study_date_from_preamble(sheet)
        if study_date and meta.study_date is None:
            meta.study_date = datetime.combine(study_date, datetime.min.time())
        if meta.city is None:
            meta.city = _preamble_city(sheet)

        observations: list[Observation] = []
        current: Observation | None = None
        last_zone: str | None = None
        crossing_col = columns.get("crossing")
        exit_col = columns["exit_side"]

        for row in sheet.rows:
            zone = self._zone(row, columns=columns) or last_zone
            if zone:
                last_zone = zone
            started = self._start_trip(
                row,
                columns=columns,
                study_date=study_date,
                meta=meta,
                source_file=source_file,
                sheet_name=sheet.name,
                zone=zone,
            )
            if started is not None:
                current = started
                observations.append(current)
                continue
            if current is None:
                continue
            # Continuation rows carry the crossing direction and the final exit side.
            if crossing_col and not current.direction:
                current.direction = str(row.get(crossing_col) or "").strip() or None
            if not current.exit_name:
                current.exit_name = leg_cardinal_token(row.get(exit_col))

        for obs in observations:
            obs.movement = _movement_for(
                crossing=obs.direction, entry=obs.entry_name, exit_=obs.exit_name
            )
            obs.worksheet = sheet.name
        return observations

    def _start_trip(
        self,
        row: dict[str, str],
        *,
        columns: dict[str, str],
        study_date: date | None,
        meta: StudyMetadata,
        source_file: str,
        sheet_name: str,
        zone: str | None,
    ) -> Observation | None:
        mode = str(row.get(columns["mode"]) or "").strip()
        value = parse_decimal(row.get(columns["count"]))
        if not mode or not is_present_obs_value(value):
            return None

        timestamp = self._timestamp(row, columns=columns, study_date=study_date)
        if timestamp is None:
            return None
        if meta.study_date is None:
            meta.study_date = timestamp

        if zone and meta.intersection_int_id is None:
            meta.intersection_int_id = zone
        if meta.location_on is None and columns.get("street"):
            meta.location_on = str(row.get(columns["street"]) or "").strip() or None

        vehicle_code = vehicle_type_code_from_label(mode)
        return Observation(
            obs_timestamp=timestamp,
            metric=_metric_for(vehicle_code, mode),
            value=value,
            direction=(
                str(row.get(columns["crossing"]) or "").strip() or None
                if columns.get("crossing")
                else None
            ),
            vehicle_class=vehicle_code or mode,
            segment=zone,
            entry_name=leg_cardinal_token(row.get(columns["entry_side"])),
            exit_name=leg_cardinal_token(row.get(columns["exit_side"])),
            worksheet=sheet_name,
            source_file=source_file,
        )

    @staticmethod
    def _timestamp(
        row: dict[str, str], *, columns: dict[str, str], study_date: date | None
    ) -> datetime | None:
        if study_date is None:
            return None
        time_col = columns.get("entry_time")
        parsed = _parse_time_only(row.get(time_col)) if time_col else None
        if parsed is None:
            return None
        return datetime.combine(study_date, parsed)

    @staticmethod
    def _zone(row: dict[str, str], *, columns: dict[str, str]) -> str | None:
        zone_col = columns.get("zone")
        raw = str(row.get(zone_col) or "").strip() if zone_col else ""
        if not raw:
            return None
        match = _ZONE_RE.search(raw)
        if match:
            return f"{int(match.group(1)):03d}"
        return parse_location_index(raw)
