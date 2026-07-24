"""CoD drone trip-generation workbooks (IN/OUT columns with approach labels)."""

from __future__ import annotations

from datetime import datetime, time
from pathlib import Path
from typing import Any

from app.bt.bt_parse import parse_location_index
from app.ingest.extractors.adapters.cod_form_utils import (
    approach_from_direction_label,
    cells,
    decimal_value,
    flow_from_header,
    is_direction_row,
    is_in_out_row,
    is_present_obs_value,
    label_value,
    location_index_from_filename,
    matrix_contains_text,
    parse_bracket_location_id,
    study_date_from_matrix,
    timestamp_from_row,
)
from app.ingest.extractors.config_extractor import _preamble_label_value
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code


class CodDroneTripGenAdapter:
    """Trip Generation grid: location IDs, IN/OUT pairs, and approach direction row."""

    id = "cod_drone_trip_gen"
    deliverable_type = "Drone"
    priority = 92
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        for sheet in workbook.sheets:
            matrix = self._sheet_matrix(sheet)
            if not matrix_contains_text(matrix, "trip generation"):
                continue
            if self._resolve_layout(sheet) is not None:
                return 0.9
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        observations: list[Observation] = []
        meta = StudyMetadata(deliverable_type=self.deliverable_type, source_file=source_file)
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            layout = self._resolve_layout(sheet)
            if layout is None:
                continue
            sheet_obs = self._extract_sheet(
                sheet,
                layout=layout,
                meta=meta,
                project_hint=project_hint,
                source_file=source_file,
            )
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
        )

    @staticmethod
    def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
        matrix = [list(row) for row in sheet.preamble_rows or []]
        matrix.append(list(sheet.headers))
        matrix.extend(sheet.raw_rows)
        return matrix

    def _resolve_layout(self, sheet: TableSheet) -> dict[str, Any] | None:
        matrix = self._sheet_matrix(sheet)
        if not matrix_contains_text(matrix, "trip generation"):
            return None

        location_row: list[str] | None = None
        direction_row: list[str] | None = None
        time_col: str | None = None

        for row in sheet.preamble_rows or []:
            row_cells = cells(row)
            if any(parse_bracket_location_id(cell) for cell in row_cells):
                location_row = row_cells

        headers = list(sheet.headers)
        if not is_in_out_row(headers):
            return None

        for candidate in sheet.raw_rows[:3]:
            row_cells = cells(candidate)
            if is_direction_row(row_cells):
                direction_row = row_cells
                break

        if direction_row is None:
            return None

        for header in headers:
            if str(header or "").strip().upper() in {"TIME", "COL"}:
                time_col = header
                break
        if time_col is None and headers:
            time_col = headers[0]

        column_meta: list[dict[str, str | None]] = []
        current_location: str | None = None
        for idx, header in enumerate(headers):
            loc_cell = location_row[idx] if location_row and idx < len(location_row) else ""
            parsed_loc = parse_bracket_location_id(loc_cell)
            if parsed_loc:
                current_location = parsed_loc
            flow = flow_from_header(header)
            if not flow:
                continue
            direction_cell = direction_row[idx] if idx < len(direction_row) else ""
            approach = approach_from_direction_label(direction_cell)
            if not approach:
                continue
            column_meta.append(
                {
                    "header": header,
                    "flow": flow,
                    "approach": approach,
                    "location_index": current_location,
                }
            )

        if not column_meta:
            return None

        data_start = 1 if sheet.raw_rows and is_direction_row(sheet.raw_rows[0]) else 0
        return {
            "time_col": time_col,
            "column_meta": column_meta,
            "data_start": data_start,
            "matrix": matrix,
        }

    def _extract_sheet(
        self,
        sheet: TableSheet,
        *,
        layout: dict[str, Any],
        meta: StudyMetadata,
        project_hint: str | None,
        source_file: str,
    ) -> list[Observation]:
        matrix = layout["matrix"]
        study_date = study_date_from_matrix(matrix)
        if study_date and meta.study_date is None:
            meta.study_date = datetime.combine(study_date, time.min)

        if meta.project_id is None:
            meta.project_id = parse_project_code(
                label_value(matrix, "project id", "project #", "prj #")
                or project_hint
                or parse_project_code(sheet.name)
            )
        if meta.station_id is None:
            meta.station_id = (
                parse_location_index(label_value(matrix, "location id", "loc #", "location#"))
                or location_index_from_filename(source_file)
            )
        if meta.location_on is None:
            meta.location_on = _preamble_label_value(sheet, "location") or label_value(matrix, "location")

        observations: list[Observation] = []
        time_col = layout["time_col"]
        data_start = int(layout["data_start"])

        for row in sheet.rows[data_start:]:
            ts = timestamp_from_row(
                row,
                time_col=time_col,
                study_date=study_date or (meta.study_date.date() if meta.study_date else None),
            )
            if ts is None:
                continue
            if meta.study_date is None:
                meta.study_date = ts

            for col in layout["column_meta"]:
                header = str(col["header"])
                value = decimal_value(row.get(header))
                if not is_present_obs_value(value):
                    continue
                observations.append(
                    Observation(
                        obs_timestamp=ts,
                        metric="Volume Count",
                        value=value,
                        movement=str(col["approach"]),
                        direction=str(col["flow"]),
                        segment=str(col["location_index"]) if col.get("location_index") else None,
                        worksheet=sheet.name,
                        source_file=source_file,
                    )
                )
        return observations
