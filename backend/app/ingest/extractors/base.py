"""Extractor plugin contract."""

from __future__ import annotations

from typing import Protocol

from app.ingest.model.canonical import CanonicalDataset
from app.ingest.readers import RawWorkbook


class DeliverableExtractor(Protocol):
    """Open/Closed: new deliverables implement this; pipeline stays unchanged."""

    id: str
    deliverable_type: str
    priority: int  # higher wins when multiple match

    def matches(self, workbook: RawWorkbook) -> float:
        """Return confidence 0.0–1.0 based on table structure/headers (not filename)."""
        ...

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        ...
