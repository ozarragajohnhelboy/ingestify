"""Fixed-width MetroCount / agency PRN volume and class files."""

from __future__ import annotations

from pathlib import Path

from app.deliverable.deliverable_parse import _PRN_DATA_ROW_RE, _parse_fixed_width_prn
from app.ingest.extractors.adapters.parsed_bridge import canonical_from_parsed
from app.ingest.model.canonical import CanonicalDataset
from app.ingest.readers import RawWorkbook


def _looks_like_fixed_width_prn(workbook: RawWorkbook) -> bool:
    name = str(workbook.filename or "").lower()
    if not name.endswith(".prn"):
        return False
    lines: list[str] = []
    if workbook.payload:
        text = workbook.payload.decode("utf-8", errors="replace")
        lines = [ln.rstrip("\r\n") for ln in text.splitlines() if ln.strip()]
    elif workbook.sheets:
        for row in workbook.sheets[0].raw_rows or []:
            if row:
                lines.append(str(row[0] or ""))
            if len(lines) >= 40:
                break
    if len(lines) < 2:
        return False
    header_tokens = lines[0].split()
    if len(header_tokens) < 8:
        return False
    hits = sum(1 for line in lines[:120] if _PRN_DATA_ROW_RE.match(line.strip()))
    return hits >= 2


class PrnFixedWidthAdapter:
    """Matches Louisiana volume PRN and Oregon/Maine/PennDOT class PRN layouts."""

    id = "prn_fixed_width"
    deliverable_type = "PRN"
    priority = 90
    min_confidence = 0.5

    def matches(self, workbook: RawWorkbook) -> float:
        if workbook.source_kind not in {"text", "csv"}:
            # TextReader marks .prn as text; tolerate csv if misclassified.
            name = str(workbook.filename or "").lower()
            if not name.endswith(".prn"):
                return 0.0
        return 0.9 if _looks_like_fixed_width_prn(workbook) else 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        if not workbook.payload:
            raise ValueError(f"{self.id}: original file bytes required for {Path(workbook.filename).name}")
        parsed = _parse_fixed_width_prn(workbook.filename, workbook.payload, project_hint)
        if parsed is None:
            raise ValueError(f"{self.id}: no PRN interval rows in {Path(workbook.filename).name}")
        return canonical_from_parsed(
            parsed,
            filename=workbook.filename,
            extractor_id=self.id,
            project_hint=project_hint,
        )
