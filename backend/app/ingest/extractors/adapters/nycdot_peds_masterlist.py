"""NYCDOT Peds Masterlist workbooks (Loc ID / SIDE / DIR time grids)."""

from __future__ import annotations

from pathlib import Path

from app.deliverable.deliverable_xlsx_parse import parse_deliverable_xlsx
from app.ingest.extractors.adapters.parsed_bridge import canonical_from_parsed
from app.ingest.model.canonical import CanonicalDataset
from app.ingest.readers import RawWorkbook


def _sheet_matrix(sheet) -> list[list]:
    rows: list[list] = []
    rows.extend(list(row) for row in (sheet.preamble_rows or []))
    if sheet.headers:
        rows.append(list(sheet.headers))
    rows.extend(list(row) for row in (sheet.raw_rows or []))
    return rows


def _has_peds_masterlist_layout(workbook: RawWorkbook) -> bool:
    from app.deliverable.deliverable_xlsx_parse import _is_peds_masterlist_sheet

    if workbook.source_kind != "excel":
        return False
    for sheet in workbook.sheets:
        if _is_peds_masterlist_sheet(_sheet_matrix(sheet)):
            return True
    return False


class NycdotPedsMasterlistAdapter:
    id = "nycdot_peds_masterlist"
    deliverable_type = "Bikes and Peds"
    priority = 91
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.85 if _has_peds_masterlist_layout(workbook) else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        if not workbook.payload:
            raise ValueError(f"{self.id}: original file bytes required for {Path(workbook.filename).name}")
        parsed = parse_deliverable_xlsx(
            filename=workbook.filename,
            payload=workbook.payload,
            project_code_hint=project_hint,
        )
        if parsed is None:
            raise ValueError(f"{self.id}: could not parse {Path(workbook.filename).name}")
        summary = parsed.parse_summary or {}
        if str(summary.get("format") or "") != "xlsx_nyc_peds_masterlist":
            raise ValueError(
                f"{self.id}: expected xlsx_nyc_peds_masterlist, got {summary.get('format')!r}"
            )
        return canonical_from_parsed(
            parsed,
            filename=workbook.filename,
            extractor_id=self.id,
            project_hint=project_hint,
        )
