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

from app.ingest.extractors.config_extractor import _dec, _parse_time_only, _parse_ts
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.readers import RawWorkbook
from app.services.project_identity import parse_project_code


def _cells(row: list[Any]) -> list[str]:
    return [str(c or "").strip() for c in row]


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


class NycdotPedsGridAdapter:
    """`Start Time` header row followed by numbered sidewalk/crossing columns."""

    id = "nycdot_peds_grid"
    deliverable_type = "Pedestrian Count"
    priority = 75
    min_confidence = 0.5

    @staticmethod
    def _header_row(raw_rows: list[list[Any]]) -> int | None:
        for i, row in enumerate(raw_rows):
            cells = _cells(row)
            if cells[:1] and cells[0].lower() == "start time" and sum(c.isdigit() for c in cells[1:]) >= 3:
                return i
        return None

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.7 if any(self._header_row(s.raw_rows) is not None for s in workbook.sheets) else 0.0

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
            hidx = self._header_row(sheet.raw_rows)
            if hidx is None:
                continue
            labels = [c for c in _cells(sheet.raw_rows[hidx][1:]) if c]
            study_date = _find_date(sheet.raw_rows[:hidx]) or date.today()
            if meta.study_date is None:
                meta.study_date = datetime.combine(study_date, time.min)

            sheet_obs: list[Observation] = []
            for row in sheet.raw_rows[hidx + 1 :]:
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
                            movement=f"SW{label}",
                            direction=f"SW{label}",
                            vehicle_class="Pedestrian",
                            segment=f"SW{label}",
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


class NycdotTmcGridAdapter:
    """`DIR` header row of numbered movement legs, grouped by vehicle class per interval."""

    id = "nycdot_tmc_grid"
    deliverable_type = "Turning Movement Count"
    priority = 76
    min_confidence = 0.5

    @staticmethod
    def _dir_row(raw_rows: list[list[Any]]) -> int | None:
        for i, row in enumerate(raw_rows):
            cells = [c.lower() for c in _cells(row)]
            if "dir" in cells[:4] and sum(c.isdigit() for c in cells) >= 4:
                return i
        return None

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.75 if any(self._dir_row(s.raw_rows) is not None for s in workbook.sheets) else 0.0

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
            rows = sheet.raw_rows
            didx = self._dir_row(rows)
            if didx is None:
                continue
            dir_cells = _cells(rows[didx])
            movements = [c for c in dir_cells if c.isdigit()]
            move_start = len(dir_cells) - len(movements)
            preamble = rows[:didx]
            interval_txt = _label_value(preamble, "interval") or ""
            interval_min = int("".join(ch for ch in interval_txt if ch.isdigit()) or 0) or None
            study_date = _find_date(preamble) or date.today()

            if meta.study_date is None:
                meta.study_date = datetime.combine(study_date, time.min)
            if meta.station_id is None:
                meta.station_id = _label_value(preamble, "node id")
            if meta.location_on is None:
                meta.location_on = " / ".join(
                    x for x in (_label_value(preamble, "location 1"), _label_value(preamble, "location 2")) if x
                ) or None
            if meta.interval_min is None:
                meta.interval_min = interval_min

            sheet_obs: list[Observation] = []
            last_from = None
            for row in rows[didx + 2 :]:  # +2 skips the From/To/Class label + daily-total row
                cells = _cells(row)
                cells += [""] * max(0, len(dir_cells) - len(cells))
                frm, cls = cells[0], cells[2]
                if frm:
                    last_from = frm
                t = _parse_time_only(last_from) if last_from else None
                if t is None or not cls:
                    continue
                ts = datetime.combine(study_date, t)
                for label, cell in zip(movements, cells[move_start:]):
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
