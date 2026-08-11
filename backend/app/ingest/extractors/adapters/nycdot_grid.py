"""Adapters for NYCDOT's transposed presentation grids (TMC + Peds).

Both templates use plain sequential numbers (movement legs / sidewalk IDs) as
column labels, which the generic header-row picker deliberately discounts (it
treats mostly-numeric rows as data, not headers). So we scan `raw_rows` for a
recognizable anchor row instead of relying on `TableSheet.headers`/`rows`.
"""

from __future__ import annotations

from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from app.count_data.lookups import movement_token_from_text, sync_obs_movement
from app.ingest.extractors.config_extractor import (
    _dec,
    _direction_from_preamble,
    _find_col,
    _norm,
    _parse_time_only,
    _parse_ts,
    _preamble_label_value,
    _resolve_row_timestamp,
    _study_date_from_preamble,
    _vehicle_class_from_preamble,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.readers import RawWorkbook, TableSheet
from app.services.project_identity import parse_project_code


def _cells(row: list[Any]) -> list[str]:
    # Do not use `c or ""` — integer 0 is a valid count and must stay "0".
    return ["" if c is None else str(c).strip() for c in row]


def _find_date(rows: list[list[Any]]) -> date | None:
    for row in rows:
        for cell in row:
            parsed = _parse_ts(cell)
            if parsed and parsed.year > 1971:
                return parsed.date()
    return None


def _label_value(rows: list[list[Any]], label: str) -> str | None:
    key = label.lower()
    for row in rows:
        cells = _cells(row)
        if cells and key in cells[0].lower():
            return cells[1] if len(cells) > 1 and cells[1] else None
    return None


def _preamble_matrix(sheet: TableSheet) -> list[list[Any]]:
    return [list(row) for row in sheet.preamble_rows or []]


def _sheet_matrix(sheet: TableSheet) -> list[list[Any]]:
    """Reconstruct sheet rows so DIR/grid anchors survive a wrong header pick.

    Header scoring can latch onto a numeric data row (e.g. ``PEDS / Walker``),
    pushing the real ``DIR`` / ``From / To / Class`` anchors into ``preamble_rows``.
    Grid adapters must scan the full reconstructed matrix, not only ``raw_rows``.
    """
    rows: list[list[Any]] = [list(row) for row in sheet.preamble_rows or []]
    if sheet.headers:
        rows.append(list(sheet.headers))
    rows.extend(list(row) for row in sheet.raw_rows or [])
    return rows


def _dir_row_index(rows: list[list[Any]], *, min_digits: int = 2) -> int | None:
    for i, row in enumerate(rows):
        cells = _cells(row)
        lowered = [c.lower() for c in cells]
        if "dir" in lowered[:4] and sum(c.isdigit() for c in cells) >= min_digits:
            return i
    return None


def _is_count_column_header(token: str) -> bool:
    text = str(token or "").strip()
    if not text:
        return False
    return text.isdigit() or (text.count(".") <= 1 and text.replace(".", "", 1).isdigit())


def _numeric_column_labels(header_cells: list[str], *, start_col: int = 4) -> tuple[list[str], int]:
    labels: list[str] = []
    start: int | None = None
    for i in range(start_col, len(header_cells)):
        token = header_cells[i]
        if _is_count_column_header(token):
            if start is None:
                start = i
            labels.append(token)
        elif start is not None and labels:
            break
    if start is None or len(labels) < 2:
        return [], 0
    return labels, start


def _sum_numeric_columns(
    rows: list[list[Any]],
    *,
    start_row: int,
    start_col: int,
    col_count: int,
    max_rows: int = 500,
) -> list[int]:
    totals = [0] * col_count
    scanned = 0
    for row in rows[start_row:]:
        if scanned >= max_rows:
            break
        cells = _cells(row)
        if not any(cells):
            continue
        scanned += 1
        for j in range(col_count):
            col = start_col + j
            if col >= len(cells):
                continue
            value = _dec(cells[col])
            if value is not None:
                totals[j] += int(value)
    return totals


def _header_numeric_cells_are_column_totals(
    rows: list[list[Any]],
    dir_idx: int,
    header_labels: list[str],
    start_col: int,
) -> bool:
    """True when the From/To/Class row carries per-direction totals, not movement ids."""
    if len(header_labels) < 2:
        return False
    try:
        header_totals = [int(str(label).strip()) for label in header_labels]
    except ValueError:
        return False
    data_totals = _sum_numeric_columns(
        rows,
        start_row=dir_idx + 2,
        start_col=start_col,
        col_count=len(header_labels),
    )
    return header_totals == data_totals


def _sequential_dir_labels(labels: list[str]) -> bool:
    if len(labels) < 2:
        return False
    try:
        ints = [int(str(label).strip()) for label in labels]
    except ValueError:
        return False
    return ints == list(range(ints[0], ints[0] + len(ints)))


def _header_labels_look_like_segment_ids(
    dir_movements: list[str],
    header_labels: list[str],
) -> bool:
    try:
        header_ints = [int(str(label).strip()) for label in header_labels]
    except ValueError:
        return False
    if not header_ints:
        return False
    threshold = max(len(dir_movements) * 5, 50)
    return max(header_ints) >= threshold


def _movement_columns_from_grid(rows: list[list[Any]], dir_idx: int) -> tuple[list[str], int]:
    """Movement labels and the column index where interval counts begin.

    NYCDOT custom templates sometimes put only 1–2 sequence numbers on the DIR row
    while the From/To/Class header row carries the real sidewalk/segment ids (e.g.
    123, 133). Prefer those header labels when present.
    """
    dir_cells = _cells(rows[dir_idx])
    dir_movements, dir_start = _dir_movements(dir_cells)

    header_idx = dir_idx + 1
    if header_idx < len(rows):
        header_cells = _cells(rows[header_idx])
        header_lower = [c.lower() for c in header_cells]
        if any(token in header_lower[:4] for token in ("from", "class")):
            labels, start = _numeric_column_labels(header_cells, start_col=4)
            if len(labels) >= 2:
                totals_row = _header_numeric_cells_are_column_totals(rows, dir_idx, labels, start)
                segment_ids = _header_labels_look_like_segment_ids(dir_movements, labels)
                if totals_row or (not segment_ids and _sequential_dir_labels(dir_movements)):
                    return dir_movements, dir_start
                return labels, start

    if len(dir_movements) >= 2:
        return dir_movements, dir_start
    return [], 0


def _dir_movements(dir_cells: list[str]) -> tuple[list[str], int]:
    """Contiguous numbered DIR legs and the column where they start.

    Trailing empty cells from Excel width padding must not shift ``move_start``.
    """
    start: int | None = None
    labels: list[str] = []
    for i, cell in enumerate(dir_cells):
        if cell.isdigit():
            if start is None:
                start = i
            labels.append(cell)
        elif start is not None:
            break
    if start is None or not labels:
        return [], 0
    return labels, start


def _has_sub_class_label(rows: list[list[Any]], dir_idx: int) -> bool:
    if dir_idx + 1 >= len(rows):
        return False
    labels = {c.lower() for c in _cells(rows[dir_idx + 1]) if c}
    return "sub-class" in labels or "subclass" in labels


# Ebikes custom template classes — not the single "Bike" vehicle class on TMC grids.
_EBIKES_CLASS_TOKENS = frozenset(
    {
        "bicycles",
        "bicycle",
        "e-bikes",
        "e-bike",
        "ebikes",
        "ebike",
        "peds",
        "pedestrian",
        "pedestrians",
    }
)


def _has_ebikes_classes(rows: list[list[Any]], dir_idx: int) -> bool:
    for row in rows[dir_idx + 2 : dir_idx + 40]:
        cells = _cells(row)
        if len(cells) < 3:
            continue
        class_token = cells[2].lower().strip()
        if class_token in _EBIKES_CLASS_TOKENS:
            return True
        if class_token.startswith("e-") or "bicycle" in class_token:
            return True
    return False


def _is_bikes_ebikes_grid(rows: list[list[Any]], dir_idx: int) -> bool:
    """Bikes Peds Ebikes uses Sub-Class + Bicycles/E-Bikes/PEDS — TMC only has Class."""
    if _has_sub_class_label(rows, dir_idx):
        return True
    return _has_ebikes_classes(rows, dir_idx)


def _interval_min_from_text(text: str | None) -> int | None:
    digits = "".join(ch for ch in str(text or "") if ch.isdigit())
    return int(digits) if digits else None


def _study_date_from_nycdot_sheet(sheet: TableSheet, rows_before_grid: list[list[Any]]) -> date:
    for label in ("start date", "date"):
        val = _preamble_label_value(sheet, label)
        if val:
            parsed = _parse_ts(val)
            if parsed and parsed.year > 1971:
                return parsed.date()
    from_preamble = _study_date_from_preamble(sheet)
    if from_preamble:
        return from_preamble
    found = _find_date(_preamble_matrix(sheet) + rows_before_grid)
    if found:
        return found
    return date.today()


def _apply_nycdot_preamble_meta(
    sheet: TableSheet,
    meta: StudyMetadata,
    rows_before_grid: list[list[Any]],
) -> date:
    """Fill study metadata from NYCDOT label rows above the presentation grid."""
    preamble = _preamble_matrix(sheet)
    context = preamble + rows_before_grid

    study_date = _study_date_from_nycdot_sheet(sheet, rows_before_grid)
    if meta.study_date is None:
        meta.study_date = datetime.combine(study_date, time.min)

    if meta.node_id is None:
        meta.node_id = _preamble_label_value(sheet, "node id") or _label_value(context, "node id")

    location_index = _preamble_label_value(
        sheet,
        "location",
        "location id",
        "location_id",
    ) or _label_value(context, "location")
    if meta.intersection_int_id is None and location_index:
        meta.intersection_int_id = location_index
    if meta.station_id is None:
        meta.station_id = location_index or meta.node_id

    loc_ns = (
        _preamble_label_value(sheet, "location1 (n/s)", "location 1")
        or _label_value(context, "location1 (n/s)")
        or _label_value(context, "location 1")
    )
    loc_ew = (
        _preamble_label_value(sheet, "location2 (e/w)", "location 2")
        or _label_value(context, "location2 (e/w)")
        or _label_value(context, "location 2")
    )
    if meta.location_from is None and loc_ns:
        meta.location_from = loc_ns
    if meta.location_to is None and loc_ew:
        meta.location_to = loc_ew
    if meta.location_on is None:
        parts = [x for x in (loc_ns, loc_ew) if x]
        if parts:
            meta.location_on = " / ".join(parts)

    borough = _preamble_label_value(sheet, "borough code") or _label_value(context, "borough code")
    if meta.borough_code is None and borough:
        try:
            meta.borough_code = int(borough)
        except ValueError:
            pass

    if meta.interval_min is None:
        interval_txt = (
            _preamble_label_value(sheet, "interval (min)", "interval_min", "interval_minutes")
            or _label_value(context, "interval")
        )
        meta.interval_min = _interval_min_from_text(interval_txt)

    return study_date


class NycdotPedsGridAdapter:
    """`Start Time` header row followed by numbered sidewalk/crossing columns."""

    id = "nycdot_peds_grid"
    deliverable_type = "Bikes and Peds"
    # Keep NYCDOT grids inside rank_fast's evaluation window (auto-detect).
    priority = 94
    min_confidence = 0.5

    @staticmethod
    def _header_row(rows: list[list[Any]]) -> int | None:
        for i, row in enumerate(rows):
            cells = _cells(row)
            if cells[:1] and cells[0].lower() == "start time" and sum(c.isdigit() for c in cells[1:]) >= 2:
                return i
        return None

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.7 if any(self._header_row(_sheet_matrix(s)) is not None for s in workbook.sheets) else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint or source_file),
            source_file=source_file,
        )
        observations: list[Observation] = []
        sheets_used: list[str] = []
        meta.extras["workbook_sheets"] = [s.name for s in workbook.sheets]

        for sheet in workbook.sheets:
            rows = _sheet_matrix(sheet)
            hidx = self._header_row(rows)
            if hidx is None:
                continue
            labels = [c for c in _cells(rows[hidx][1:]) if c]
            study_date = _apply_nycdot_preamble_meta(sheet, meta, rows[:hidx])

            sheet_obs: list[Observation] = []
            for row in rows[hidx + 1 :]:
                cells = _cells(row)
                t = _parse_time_only(cells[0]) if cells else None
                if t is None:
                    continue
                ts = datetime.combine(study_date, t)
                for label, cell in zip(labels, cells[1:]):
                    value = _dec(cell)
                    if value is None:
                        continue
                    sheet_obs.append(
                        Observation(
                            obs_timestamp=ts,
                            metric="Pedestrian Count",
                            value=value,
                            movement=label,
                            vehicle_class="BT-PEDS",
                            segment=label,
                            worksheet=sheet.name,
                            source_file=source_file,
                            dimensions={"sidewalk_id": label},
                        )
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
            metadata=meta, observations=observations, source_format="excel", extractor_id=self.id
        )


class NycdotTmcGridAdapter:
    """`DIR` header row of numbered movement legs, grouped by vehicle class per interval."""

    id = "nycdot_tmc_grid"
    deliverable_type = "Turning Movement Count"
    # Keep NYCDOT grids inside rank_fast's evaluation window (auto-detect).
    priority = 95
    min_confidence = 0.5

    @staticmethod
    def _dir_row(rows: list[list[Any]]) -> int | None:
        didx = _dir_row_index(rows)
        if didx is None:
            return None
        # Bikes/Peds Ebikes custom templates share the DIR layout but carry
        # Sub-Class + Bicycles/E-Bikes/PEDS — those belong to nycdot_bikes_ebikes_grid.
        if _is_bikes_ebikes_grid(rows, didx):
            return None
        return didx

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.75 if any(self._dir_row(_sheet_matrix(s)) is not None for s in workbook.sheets) else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint),
            source_file=source_file,
        )
        observations: list[Observation] = []
        sheets_used: list[str] = []

        for sheet in workbook.sheets:
            rows = _sheet_matrix(sheet)
            didx = self._dir_row(rows)
            if didx is None:
                continue
            dir_cells = _cells(rows[didx])
            movements, move_start = _movement_columns_from_grid(rows, didx)
            if not movements:
                movements, move_start = _dir_movements(dir_cells)
            if not movements:
                continue
            study_date = _apply_nycdot_preamble_meta(sheet, meta, rows[:didx])

            sheet_obs: list[Observation] = []
            last_from = None
            for row in rows[didx + 2 :]:  # +2 skips the From/To/Class label + daily-total row
                cells = _cells(row)
                cells += [""] * max(0, move_start + len(movements) - len(cells))
                frm, cls = cells[0], cells[2]
                if frm:
                    last_from = frm
                t = _parse_time_only(last_from) if last_from else None
                if t is None or not cls:
                    continue
                ts = datetime.combine(study_date, t)
                for label, cell in zip(movements, cells[move_start : move_start + len(movements)]):
                    value = _dec(cell)
                    if value is None:
                        continue
                    sheet_obs.append(
                        Observation(
                            obs_timestamp=ts,
                            metric="Volume Count",
                            value=value,
                            movement=label,
                            vehicle_class=cls,
                            worksheet=sheet.name,
                            source_file=source_file,
                        )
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
            metadata=meta, observations=observations, source_format="excel", extractor_id=self.id
        )


class NycdotBikesEbikesGridAdapter:
    """NYCDOT Bikes Peds Ebikes custom template: DIR + Class/Sub-Class count grid."""

    id = "nycdot_bikes_ebikes_grid"
    deliverable_type = "Bikes and Peds"
    # Above generic TMC/screenline plugins so auto-detect rank_fast evaluates it.
    priority = 96
    min_confidence = 0.5

    @staticmethod
    def _dir_row(rows: list[list[Any]]) -> int | None:
        didx = _dir_row_index(rows)
        if didx is None:
            return None
        if _is_bikes_ebikes_grid(rows, didx):
            return didx
        return None

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.85 if any(self._dir_row(_sheet_matrix(s)) is not None for s in workbook.sheets) else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=self.deliverable_type,
            project_id=parse_project_code(project_hint or source_file),
            source_file=source_file,
        )
        observations: list[Observation] = []
        sheets_used: list[str] = []
        meta.extras["workbook_sheets"] = [s.name for s in workbook.sheets]

        for sheet in workbook.sheets:
            rows = _sheet_matrix(sheet)
            didx = self._dir_row(rows)
            if didx is None:
                continue
            dir_cells = _cells(rows[didx])
            movements, move_start = _movement_columns_from_grid(rows, didx)
            if not movements:
                movements, move_start = _dir_movements(dir_cells)
            if not movements:
                continue
            study_date = _apply_nycdot_preamble_meta(sheet, meta, rows[:didx])

            segment_id = (
                _preamble_label_value(sheet, "segment id", "segment_id")
                or _label_value(_preamble_matrix(sheet) + rows[:didx], "segment id")
            )
            if meta.segment_id is None and segment_id:
                meta.segment_id = segment_id
            if meta.station_id is None and segment_id:
                meta.station_id = segment_id

            count_type = (
                _preamble_label_value(sheet, "count type")
                or _label_value(_preamble_matrix(sheet) + rows[:didx], "count type")
            )
            if count_type:
                meta.extras["count_type"] = count_type

            sheet_obs: list[Observation] = []
            last_from = None
            last_class = ""
            for row in rows[didx + 2 :]:
                cells = _cells(row)
                cells += [""] * max(0, max(move_start + len(movements), 4) - len(cells))
                frm, cls, sub = cells[0], cells[2], cells[3] if len(cells) > 3 else ""
                if frm:
                    last_from = frm
                if cls:
                    last_class = cls
                t = _parse_time_only(last_from) if last_from else None
                class_name = cls or last_class
                if t is None or not class_name:
                    continue
                vehicle_class = f"{class_name} / {sub}".strip(" /") if sub else class_name
                ts = datetime.combine(study_date, t)
                metric = "Pedestrian Count" if "ped" in class_name.lower() else "Bike Count"
                for label, cell in zip(movements, cells[move_start : move_start + len(movements)]):
                    value = _dec(cell)
                    if value is None:
                        continue
                    sheet_obs.append(
                        Observation(
                            obs_timestamp=ts,
                            metric=metric,
                            value=value,
                            movement=label,
                            vehicle_class=vehicle_class,
                            segment=segment_id,
                            worksheet=sheet.name,
                            source_file=source_file,
                            dimensions={
                                "dir_id": label,
                                "class": class_name,
                                "sub_class": sub or None,
                            },
                        )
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
            metadata=meta, observations=observations, source_format="excel", extractor_id=self.id
        )


_VOLUME_DIRECTION_HEADERS = frozenset({"nb", "sb", "eb", "wb"})


def _is_nycdot_atr_volume_sheet(sheet: TableSheet) -> bool:
    """NYCDOT ATR volume: preamble Count Type + Date/Time grid with Count or direction column."""
    count_type = _preamble_label_value(sheet, "count type") or _label_value(
        _preamble_matrix(sheet), "count type"
    )
    if _norm(str(count_type or "")) != "atr":
        return False
    headers = {_norm(h) for h in sheet.headers or []}
    if "date" not in headers or "time" not in headers:
        return False
    if "count" in headers or "volume" in headers:
        return True
    return bool(headers & _VOLUME_DIRECTION_HEADERS)


class NycdotVolumeAdapter:
    """NYCDOT ATR volume sheets: Date/Time/Count or Date/Time/{NB,SB,EB,WB} with preamble metadata."""

    id = "nycdot_volume"
    deliverable_type = "ATR Volume"
    priority = 94
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        if any(_is_nycdot_atr_volume_sheet(sheet) for sheet in workbook.sheets):
            return 0.8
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
            if not _is_nycdot_atr_volume_sheet(sheet):
                continue
            sheet_obs = self._extract_volume_sheet(sheet, meta=meta, source_file=source_file)
            if sheet_obs:
                observations.extend(sheet_obs)
                sheets_used.append(sheet.name)

        if not observations:
            raise ValueError(f"{self.id}: no observations produced for {source_file}")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        meta.extras["workbook_sheets"] = [s.name for s in workbook.sheets]
        return CanonicalDataset(
            metadata=meta, observations=observations, source_format="excel", extractor_id=self.id
        )

    def _extract_volume_sheet(
        self,
        sheet: TableSheet,
        *,
        meta: StudyMetadata,
        source_file: str,
    ) -> list[Observation]:
        headers = list(sheet.headers or [])
        date_col = _find_col(headers, ["date"])
        time_col = _find_col(headers, ["time"])
        if not date_col:
            return []

        study_date = _study_date_from_nycdot_sheet(sheet, [])
        if meta.study_date is None:
            meta.study_date = datetime.combine(study_date, time.min)

        segment_id = (
            _preamble_label_value(sheet, "segment id", "segment_id")
            or _label_value(_preamble_matrix(sheet), "segment id")
        )
        if meta.segment_id is None and segment_id:
            meta.segment_id = segment_id

        sheet_direction = _direction_from_preamble(sheet)
        sheet_vehicle_class = _vehicle_class_from_preamble(sheet)
        val_col = _find_col(headers, ["count", "volume", "value"])
        wide_cols: list[tuple[str, str]] = []
        if not val_col:
            for header in headers:
                key = _norm(header)
                if key in _VOLUME_DIRECTION_HEADERS:
                    wide_cols.append((header, header.strip().upper()))

        observations: list[Observation] = []
        for row in sheet.rows:
            ts = _resolve_row_timestamp(
                row,
                date_col=date_col,
                time_col=time_col,
                study_date=study_date,
            )
            if ts is None:
                continue
            if meta.study_date is None:
                meta.study_date = ts

            if wide_cols:
                for header, direction in wide_cols:
                    value = _dec(row.get(header))
                    if value is None:
                        continue
                    movement = movement_token_from_text(direction) or direction
                    obs = Observation(
                        obs_timestamp=ts,
                        metric="Volume Count",
                        value=value,
                        movement=movement,
                        direction=direction,
                        vehicle_class=sheet_vehicle_class,
                        segment=segment_id,
                        worksheet=sheet.name,
                        source_file=source_file,
                    )
                    sync_obs_movement(obs)
                    observations.append(obs)
                continue

            if not val_col:
                continue
            value = _dec(row.get(val_col))
            if value is None:
                continue
            movement = sheet_direction
            obs = Observation(
                obs_timestamp=ts,
                metric="Volume Count",
                value=value,
                movement=movement,
                direction=sheet_direction,
                vehicle_class=sheet_vehicle_class,
                segment=segment_id,
                worksheet=sheet.name,
                source_file=source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)

        return observations
