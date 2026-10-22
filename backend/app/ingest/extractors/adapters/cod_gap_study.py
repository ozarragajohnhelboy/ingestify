"""CoD Gap Study workbooks.

Primary layout (direction report tabs):
- Sheets named EB / WB / NB / SB (never Combined — that tab aggregates EB+WB)
- Title "GAP STUDY", "Safe Gap Time", "Gap Size (In Seconds)"
- TIME column + gap-size bins in seconds (1-5, 6-8, …, >29) with gap counts

Safe gap time (seconds) has no dedicated DB column — it is stored on study extras
and on each DelivJobTrans interval payload. Per-bin gap size labels live in
observation dimensions + interval payload gap_bins.

Fallback: older CoD paste forms (PASTE RAW DATA BELOW + NL/NT/… columns).
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from app.bt.bt_parse import parse_location_index
from app.count_data.lookups import sync_obs_movement
from app.ingest.extractors.adapters.cod_form_utils import (
    approach_from_direction_label,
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

_GAP_BIN_METRIC = "Gap Bin Count"
_GAP_PASTE_METRIC = "Gap Seconds"
_VEHICLE_MOVEMENTS = (
    "NL", "NT", "NR", "NU", "SL", "ST", "SR", "SU", "EL", "ET", "ER", "EU", "WL", "WT", "WR", "WU",
    "NBL", "NBT", "NBR", "NBU", "SBL", "SBT", "SBR", "SBU", "EBL", "EBT", "EBR", "EBU", "WBL", "WBT", "WBR", "WBU",
)
_DIRECTION_SHEET_NAMES = frozenset({"EB", "WB", "NB", "SB"})
_SKIP_ALWAYS = frozenset({"combined", "summary"})
_SKIP_WHEN_DIRECTION = frozenset(
    {
        "input",
        "input header",
        "input - ped",
        "input - bic",
        "input - bic-",
        "am",
        "md",
        "pm",
        "am - ped",
        "pm - ped",
        "am bic",
        "pm bic",
        "am - bic-",
        "md - bic",
        "pm - bic-",
    }
)
_AGGREGATE_HEADERS = frozenset({"totals", "total", "average # of gaps", "average"})
_SAFE_GAP_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)?", re.I)
_GAP_BIN_RE = re.compile(r"^(?:>\s*)?\d+(?:\s*-\s*\d+)?$", re.I)
_STOP_DATA_RE = re.compile(r"^(summary of gap|gap in sec|total:|am\s*\(|pm\s*\()", re.I)


def is_safe_gap_computation_workbook(workbook: RawWorkbook) -> bool:
    """School crossing-guard safe-gap worksheets are not Gap Study count files."""
    filename = Path(str(getattr(workbook, "filename", "") or "")).name.lower()
    normalized = " ".join(filename.replace("_", " ").replace("-", " ").split())
    if "safe gap" in normalized and "computation" in normalized:
        return True
    if not any(token in normalized for token in ("gap", "computation", "crossing", "guard")):
        return False
    for sheet in workbook.sheets or []:
        matrix = CodGapStudyAdapter._sheet_matrix(sheet)
        if (
            matrix_contains_text(matrix, "safe gap computation")
            or matrix_contains_text(matrix, "safe gap time computation")
            or matrix_contains_text(matrix, "school crossing guard assessment")
        ):
            return True
    return False


class CodGapStudyAdapter:
    id = "cod_gap_study"
    deliverable_type = "Gap Studies"
    priority = 93
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if is_safe_gap_computation_workbook(workbook):
            return 0.0
        if workbook.source_kind not in {"excel", "xls"}:
            return 0.0
        filename = Path(workbook.filename).name.lower()
        filename_hit = "gap" in filename

        direction_hits = 0
        paste_hits = 0
        for sheet in workbook.sheets:
            if self._is_combined_sheet(sheet.name):
                continue
            matrix = self._sheet_matrix(sheet)
            if self._direction_gap_layout(sheet, matrix) is not None:
                direction_hits += 1
            elif matrix_contains_text(matrix, "paste raw data below") and self._movement_layout(sheet) is not None:
                paste_hits += 1

        if direction_hits:
            return 0.97 if filename_hit else 0.95
        if paste_hits:
            return 0.95 if filename_hit else 0.92
        if filename_hit and any(
            matrix_contains_text(self._sheet_matrix(sheet), "gap study")
            or matrix_contains_text(self._sheet_matrix(sheet), "gap size")
            or matrix_contains_text(self._sheet_matrix(sheet), "paste raw data below")
            for sheet in workbook.sheets
        ):
            return 0.75
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(deliverable_type=self.deliverable_type, source_file=source_file)
        observations: list[Observation] = []
        sheets_used: list[str] = []
        warnings: list[str] = []

        self._apply_header_metadata(workbook, meta=meta, project_hint=project_hint, source_file=source_file)

        # 1) Direction gap-bin reports (EB/WB/…) — never Combined (EB+WB aggregate).
        for sheet in workbook.sheets:
            if self._is_combined_sheet(sheet.name):
                warnings.append(f"Sheet '{sheet.name}': skipped (aggregated Combined tab)")
                continue
            if self._skip_with_direction_mode(sheet.name):
                continue
            matrix = self._sheet_matrix(sheet)
            layout = self._direction_gap_layout(sheet, matrix)
            if layout is None:
                continue
            sheet_obs = self._extract_direction_gap_sheet(
                sheet,
                layout=layout,
                meta=meta,
                source_file=source_file,
            )
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)

        # 2) Fallback: paste-form Input movement grids (only when no direction bins found).
        if not observations:
            for sheet in workbook.sheets:
                if self._is_combined_sheet(sheet.name):
                    continue
                layout = self._movement_layout(sheet)
                if layout is None:
                    continue
                sheet_obs = self._extract_paste_sheet(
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
        meta.extras["workbook_sheets"] = sheets_used
        used_bins = any(o.metric == _GAP_BIN_METRIC for o in observations)
        meta.extras["source_mode"] = "direction_gap_bins" if used_bins else "paste_movements"
        if meta.interval_min is None and used_bins:
            meta.interval_min = 5
        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
            warnings=warnings,
        )

    def _apply_header_metadata(
        self,
        workbook: RawWorkbook,
        *,
        meta: StudyMetadata,
        project_hint: str | None,
        source_file: str,
    ) -> None:
        header_matrix = self._header_matrix(workbook)
        # Prefer metadata from the first direction gap sheet (has real location/date).
        for sheet in workbook.sheets:
            if self._is_combined_sheet(sheet.name) or self._skip_with_direction_mode(sheet.name):
                continue
            matrix = self._sheet_matrix(sheet)
            if self._direction_gap_layout(sheet, matrix) is not None:
                header_matrix = matrix
                break

        study_date = study_date_from_matrix(header_matrix) or self._excel_serial_date_from_matrix(header_matrix)
        if study_date:
            meta.study_date = datetime.combine(study_date, time.min)
        if meta.project_id is None:
            meta.project_id = parse_project_code(
                label_value(header_matrix, "project id", "project #", "prj #", "qtd prj #", "qtd proj#")
                or project_hint
                or source_file
            )
        if meta.station_id is None:
            loc_raw = label_value(header_matrix, "location id", "loc #", "location#", "location#:")
            # Direction sheets often put the street name after LOCATION#: — keep filename index.
            if loc_raw and re.fullmatch(r"\d{1,4}", str(loc_raw).strip()):
                meta.station_id = parse_location_index(loc_raw)
            meta.station_id = meta.station_id or location_index_from_filename(source_file)
        if meta.city is None:
            meta.city = label_value(header_matrix, "city", "vicinity")
        if meta.location_on is None:
            ns = label_value(header_matrix, "north / south", "n/s street")
            ew = label_value(header_matrix, "east / west", "e/w street")
            loc_name = label_value(header_matrix, "location#", "location#:")
            if ns and ew:
                meta.location_on = f"{ns} & {ew}"
            elif loc_name and not re.fullmatch(r"\d{1,4}", str(loc_name).strip()):
                meta.location_on = loc_name
            elif ns or ew:
                meta.location_on = ns or ew

        safe_gap = self._safe_gap_seconds_from_matrix(header_matrix)
        if safe_gap is not None:
            meta.extras["safe_gap_time_seconds"] = safe_gap

    @staticmethod
    def _is_combined_sheet(name: str | None) -> bool:
        return norm_cell(name) == "combined"

    @staticmethod
    def _skip_with_direction_mode(name: str | None) -> bool:
        text = norm_cell(name)
        if text in _SKIP_ALWAYS or text in _SKIP_WHEN_DIRECTION:
            return True
        if text.startswith("input"):
            return True
        return False

    @staticmethod
    def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
        matrix = [list(row) for row in sheet.preamble_rows or []]
        if sheet.headers:
            matrix.append(list(sheet.headers))
        matrix.extend(list(row) for row in sheet.raw_rows or [])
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

    def _direction_gap_layout(self, sheet: TableSheet, matrix: list[list[Any]] | None = None) -> dict[str, Any] | None:
        matrix = matrix if matrix is not None else self._sheet_matrix(sheet)
        sheet_token = norm_cell(sheet.name).upper()
        looks_like_direction = sheet_token in _DIRECTION_SHEET_NAMES or bool(
            approach_from_direction_label(sheet.name)
        )
        if not looks_like_direction and not matrix_contains_text(matrix, "gap study"):
            return None
        if not (
            matrix_contains_text(matrix, "gap study")
            or matrix_contains_text(matrix, "gap size")
            or matrix_contains_text(matrix, "safe gap time")
        ):
            return None

        header_idx: int | None = None
        bin_cols: list[tuple[int, str]] = []
        for idx, row in enumerate(matrix[:40]):
            row_cells = cells(row)
            if not row_cells:
                continue
            head = norm_cell(row_cells[0])
            if head != "time":
                continue
            bins: list[tuple[int, str]] = []
            for col_idx, cell in enumerate(row):
                if col_idx == 0:
                    continue
                label = self._normalize_gap_bin_label(cell)
                if label is None:
                    continue
                bins.append((col_idx, label))
            if len(bins) >= 3:
                header_idx = idx
                bin_cols = bins
                break
        if header_idx is None or not bin_cols:
            return None

        direction = (
            approach_from_direction_label(sheet.name)
            or approach_from_direction_label(label_value(matrix, "direction"))
            or (sheet_token if sheet_token in _DIRECTION_SHEET_NAMES else None)
        )
        return {
            "header_idx": header_idx,
            "bin_cols": bin_cols,
            "data_start": header_idx + 1,
            "matrix": matrix,
            "direction": direction,
            "safe_gap_seconds": self._safe_gap_seconds_from_matrix(matrix),
        }

    def _extract_direction_gap_sheet(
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

        direction = layout.get("direction")
        safe_gap = layout.get("safe_gap_seconds")
        if safe_gap is not None and meta.extras.get("safe_gap_time_seconds") is None:
            meta.extras["safe_gap_time_seconds"] = safe_gap

        observations: list[Observation] = []
        for row in matrix[int(layout["data_start"]) :]:
            row_cells = cells(row)
            if not any(row_cells):
                continue
            head = norm_cell(row_cells[0])
            if _STOP_DATA_RE.search(head):
                break
            ts = timestamp_from_excel_fraction(row[0] if row else None, study_date=study_date)
            if ts is None:
                continue

            for col_idx, bin_label in layout["bin_cols"]:
                if col_idx >= len(row):
                    continue
                value = decimal_value(row[col_idx])
                if not is_present_obs_value(value):
                    continue
                dims: dict[str, Any] = {"gap_bin_seconds": bin_label}
                if safe_gap is not None:
                    dims["safe_gap_time_seconds"] = safe_gap
                obs = Observation(
                    obs_timestamp=ts,
                    metric=_GAP_BIN_METRIC,
                    value=value,
                    movement=direction,
                    direction=direction,
                    vehicle_class=bin_label,
                    worksheet=sheet.name,
                    source_file=source_file,
                    dimensions=dims,
                )
                sync_obs_movement(obs)
                observations.append(obs)
        return observations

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

    def _extract_paste_sheet(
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
                obs = Observation(
                    obs_timestamp=ts,
                    metric=_GAP_PASTE_METRIC,
                    value=value,
                    movement=movement,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
                sync_obs_movement(obs)
                observations.append(obs)
        return observations

    @staticmethod
    def _is_gap_movement_header_row(row_cells: list[str]) -> bool:
        return is_tmc_movement_header_row(row_cells)

    @staticmethod
    def _normalize_gap_bin_label(raw: Any) -> str | None:
        text = str(raw or "").strip()
        if not text:
            return None
        compact = re.sub(r"\s+", "", text)
        lowered = compact.lower()
        if lowered in _AGGREGATE_HEADERS or "average" in lowered or lowered.startswith("total"):
            return None
        # Accept 1-5, 27-28, >29, > 29
        if _GAP_BIN_RE.match(compact) or compact.startswith(">"):
            if compact.startswith(">"):
                digits = re.sub(r"[^\d]", "", compact)
                return f">{digits}" if digits else compact
            return compact.replace(" ", "")
        return None

    @staticmethod
    def _excel_serial_date_from_matrix(matrix: list[list[Any]]) -> date | None:
        """Parse Excel day serials used on CoD DATE: cells (e.g. 46078)."""
        for row in matrix[:20]:
            row_cells = cells(row)
            for idx, cell in enumerate(row_cells):
                if norm_cell(cell).rstrip(":") != "date":
                    continue
                for value in (row[idx + 1 : idx + 4] if idx + 1 < len(row) else []):
                    parsed = CodGapStudyAdapter._excel_serial_to_date(value)
                    if parsed is not None:
                        return parsed
        for row in matrix[:20]:
            for cell in row:
                parsed = CodGapStudyAdapter._excel_serial_to_date(cell)
                if parsed is not None:
                    return parsed
        return None

    @staticmethod
    def _excel_serial_to_date(value: Any) -> date | None:
        try:
            serial = float(value)
        except (TypeError, ValueError):
            return None
        if serial < 20000 or serial > 80000:
            return None
        # Excel Windows serial epoch used by xlrd/openpyxl.
        return (datetime(1899, 12, 30) + timedelta(days=int(serial))).date()

    @staticmethod
    def _safe_gap_seconds_from_matrix(matrix: list[list[Any]]) -> float | None:
        for row in matrix[:20]:
            row_cells = cells(row)
            for idx, cell in enumerate(row_cells):
                if "safe gap" not in norm_cell(cell):
                    continue
                for value in row_cells[idx + 1 : idx + 4]:
                    match = _SAFE_GAP_RE.search(str(value or ""))
                    if match:
                        try:
                            return float(match.group(1))
                        except ValueError:
                            continue
        return None
