"""NYCDOT vehicle classification workbooks (Date / Start Time / Class grids)."""

from __future__ import annotations

from pathlib import Path

from app.deliverable.deliverable_xlsx_parse import parse_deliverable_xlsx
from app.ingest.extractors.adapters.parsed_bridge import canonical_from_parsed
from app.ingest.model.canonical import CanonicalDataset
from app.ingest.readers import RawWorkbook


def _has_vehicle_classification(workbook: RawWorkbook) -> bool:
    for sheet in workbook.sheets:
        for row in (sheet.preamble_rows or [])[:20]:
            cells = [str(c or "").strip().upper() for c in row[:4]]
            if not cells:
                continue
            if "COUNT TYPE" in cells[0] and any("VEHICLE CLASSIFICATION" in c for c in cells[1:4]):
                return True
            joined = " ".join(cells)
            if "VEHICLE CLASSIFICATION" in joined:
                return True
        headers = [str(h or "").strip().upper() for h in (sheet.headers or [])]
        if {"DATE", "START TIME", "CLASS"}.issubset(set(headers)):
            # Confirm count-type label nearby when present.
            return True
    return False


class NycVehicleClassAdapter:
    id = "nyc_vehicle_class"
    deliverable_type = "ATR Volume"
    priority = 82
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind != "excel":
            return 0.0
        return 0.8 if _has_vehicle_classification(workbook) else 0.0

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
        if str(summary.get("format") or "") != "xlsx_nyc_vehicle_class":
            raise ValueError(
                f"{self.id}: expected xlsx_nyc_vehicle_class, got {summary.get('format')!r}"
            )
        return canonical_from_parsed(
            parsed,
            filename=workbook.filename,
            extractor_id=self.id,
            project_hint=project_hint,
        )
