"""CoD gap study form workbooks (PASTE RAW DATA BELOW + NL/NT/… movement columns)."""

from __future__ import annotations

from datetime import datetime, time
from pathlib import Path
from typing import Any

from app.bt.bt_parse import parse_location_index
from app.ingest.extractors.adapters.cod_form_utils import (
    cells,
    decimal_value,
    is_present_obs_value,
    is_tmc_movement_header_row,
    label_value,
    location_index_from_filename,
    matrix_contains_text,
    norm_cell,
    study_date_from_matrix,
    timestamp_from_excel_fraction,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code

_GAP_STUDY_METRIC = "Gap Seconds"
_VEHICLE_MOVEMENTS = (
    "NL", "NT", "NR", "NU", "SL", "ST", "SR", "SU", "EL", "ET", "ER", "EU", "WL", "WT", "WR", "WU",
    "NBL", "NBT", "NBR", "NBU", "SBL", "SBT", "SBR", "SBU", "EBL", "EBT", "EBR", "EBU", "WBL", "WBT", "WBR", "WBU",
)


class CodGapStudyAdapter:
    id = "cod_gap_study"
    deliverable_type = "Gap Studies"
    priority = 93
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        filename = Path(workbook.filename).name.lower()
        filename_hit = "gap" in filename
        layout_hits = 0
        for sheet in workbook.sheets:
            matrix = self._sheet_matrix(sheet)
            if matrix_contains_text(matrix, "paste raw data below") and self._movement_layout(sheet) is not None:
                layout_hits += 1
        if layout_hits:
            return 0.92
        if filename_hit and layout_hits:
            return 0.95
        if filename_hit and any(
            matrix_contains_text(self._sheet_matrix(sheet), "paste raw data below") for sheet in workbook.sheets
        ):
            return 0.75
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(deliverable_type=self.deliverable_type, source_file=source_file)
        observations: list[Observation] = []
        sheets_used: list[str] = []

        header_matrix = self._header_matrix(workbook)
        study_date = study_date_from_matrix(header_matrix)
        if study_date:
            meta.study_date = datetime.combine(study_date, time.min)
        if meta.project_id is None:
            meta.project_id = parse_project_code(
                label_value(header_matrix, "project id", "project #", "prj #", "qtd prj #")
                or project_hint
            )
        if meta.station_id is None:
            meta.station_id = (
                parse_location_index(label_value(header_matrix, "location id", "loc #", "location#"))
                or location_index_from_filename(source_file)
            )
        if meta.location_on is None:
            ns = label_value(header_matrix, "north / south", "n/s street")
            ew = label_value(header_matrix, "east / west", "e/w street")
            if ns and ew:
                meta.location_on = f"{ns} & {ew}"
            elif ns or ew:
                meta.location_on = ns or ew

        for sheet in workbook.sheets:
            layout = self._movement_layout(sheet)
            if layout is None:
                continue
            sheet_obs = self._extract_sheet(
                sheet,
                layout=layout,
                meta=meta,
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

    @staticmethod
    def _header_matrix(workbook: RawWorkbook) -> list[list[Any]]:
        for sheet in workbook.sheets:
            name = norm_cell(sheet.name)
            if "input header" in name or name == "input header":
                return CodGapStudyAdapter._sheet_matrix(sheet)
        if workbook.sheets:
            return CodGapStudyAdapter._sheet_matrix(workbook.sheets[0])
        return []

    def _movement_layout(self, sheet: TableSheet) -> dict[str, Any] | None:
        matrix = self._sheet_matrix(sheet)
        if not matrix_contains_text(matrix, "paste raw data below"):
            return None

        header_idx: int | None = None
        header_cells: list[str] = []
        for idx, row in enumerate(matrix):
            row_cells = cells(row)
            if self._is_gap_movement_header_row(row_cells):
                header_idx = idx
                header_cells = row_cells
                break
        if header_idx is None:
            return None

        movement_cols: list[tuple[int, str]] = []
        for idx, cell in enumerate(header_cells):
            token = norm_cell(cell).upper()
            if token in _VEHICLE_MOVEMENTS:
                movement_cols.append((idx, token))

        if not movement_cols:
            return None

        data_start = header_idx + 1
        for row in matrix[data_start : data_start + 3]:
            row_cells = cells(row)
            joined = " ".join(row_cells).lower()
            if joined.startswith("geometry") or joined.startswith("paste raw data below"):
                data_start += 1

        return {
            "header_idx": header_idx,
            "movement_cols": movement_cols,
            "data_start": data_start,
            "matrix": matrix,
        }

    def _extract_sheet(
        self,
        sheet: TableSheet,
        *,
        layout: dict[str, Any],
        meta: StudyMetadata,
        source_file: str,
    ) -> list[Observation]:
        matrix = layout["matrix"]
        study_date = meta.study_date.date() if meta.study_date else study_date_from_matrix(matrix)
        if study_date is None:
            return []

        observations: list[Observation] = []
        for row in matrix[int(layout["data_start"]) :]:
            row_cells = cells(row)
            if not any(row_cells):
                continue
            ts = timestamp_from_excel_fraction(row[0] if row else None, study_date=study_date)
            if ts is None:
                continue

            for col_idx, movement in layout["movement_cols"]:
                if col_idx >= len(row):
                    continue
                value = decimal_value(row[col_idx])
                if not is_present_obs_value(value):
                    continue
                observations.append(
                    Observation(
                        obs_timestamp=ts,
                        metric=_GAP_STUDY_METRIC,
                        value=value,
                        movement=movement,
                        worksheet=sheet.name,
                        source_file=source_file,
                    )
                )
        return observations

    @staticmethod
    def _is_gap_movement_header_row(row_cells: list[str]) -> bool:
        return is_tmc_movement_header_row(row_cells)
