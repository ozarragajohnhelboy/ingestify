"""Extractor registry — discover config plugins + optional code adapters."""

from __future__ import annotations

import json
from pathlib import Path

from app.ingest.extractors.base import DeliverableExtractor
from app.ingest.extractors.config_extractor import ConfigDrivenExtractor
from app.ingest.extractors.config_schema import config_from_dict
from app.ingest.readers import RawWorkbook

_CONFIG_DIR = Path(__file__).resolve().parent / "configs"


def _min_confidence(ext: DeliverableExtractor) -> float:
    direct = getattr(ext, "min_confidence", None)
    if direct is not None:
        return float(direct)
    return float(getattr(getattr(ext, "config", None), "min_confidence", 0.55))


class ExtractorRegistry:
    def __init__(self) -> None:
        self._extractors: list[DeliverableExtractor] = []
        self._load_config_extractors()
        self._load_code_adapters()

    def _load_config_extractors(self) -> None:
        if not _CONFIG_DIR.is_dir():
            return
        for path in sorted(_CONFIG_DIR.glob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            self._extractors.append(ConfigDrivenExtractor(config_from_dict(data)))

    def _load_code_adapters(self) -> None:
        # Specialized structures (PRN / MetroCount / legacy binary-ish) as adapters
        from app.ingest.extractors.adapters.cod_drone_trip_gen import CodDroneTripGenAdapter
        from app.ingest.extractors.adapters.cod_gap_study import CodGapStudyAdapter
        from app.ingest.extractors.adapters.la_od_peds_bikes import LaOdPedsBikesAdapter
        from app.ingest.extractors.adapters.legacy_parse import LegacyParseAdapter
        from app.ingest.extractors.adapters.ms3_ped_crosswalk import Ms3PedCrosswalkAdapter
        from app.ingest.extractors.adapters.nds_adt_speed import NdsAdtSpeedAdapter
        from app.ingest.extractors.adapters.nds_average_daily import NdsAverageDailyAdapter
        from app.ingest.extractors.adapters.nds_screenline_bikes_peds import (
            NdsScreenlineBikesPedsAdapter,
            NysDtbpiIntervalsAdapter,
        )
        from app.ingest.extractors.adapters.nycdot_grid import NycdotPedsGridAdapter, NycdotTmcGridAdapter

        self._extractors.append(Ms3PedCrosswalkAdapter())
        self._extractors.append(LaOdPedsBikesAdapter())
        self._extractors.append(NdsScreenlineBikesPedsAdapter())
        self._extractors.append(NysDtbpiIntervalsAdapter())
        self._extractors.append(NdsAverageDailyAdapter())
        self._extractors.append(NdsAdtSpeedAdapter())
        self._extractors.append(CodDroneTripGenAdapter())
        self._extractors.append(CodGapStudyAdapter())
        self._extractors.append(NycdotTmcGridAdapter())
        self._extractors.append(NycdotPedsGridAdapter())
        self._extractors.append(LegacyParseAdapter())

    def register(self, extractor: DeliverableExtractor) -> None:
        self._extractors.append(extractor)

    def rank(self, workbook: RawWorkbook) -> list[tuple[DeliverableExtractor, float]]:
        """Return extractors above min confidence, best first (confidence then priority)."""
        ranked: list[tuple[float, int, DeliverableExtractor]] = []
        for ext in self._extractors:
            try:
                confidence = float(ext.matches(workbook) or 0.0)
            except Exception:
                continue
            if confidence < _min_confidence(ext):
                continue
            ranked.append((confidence, int(getattr(ext, "priority", 0)), ext))
        # Prefer higher confidence; on near-ties, prefer higher priority (more specific plugins).
        ranked.sort(key=lambda item: (round(item[0], 2), item[1]), reverse=True)
        return [(ext, conf) for conf, _pri, ext in ranked]

    def detect(self, workbook: RawWorkbook) -> tuple[DeliverableExtractor, float] | None:
        ranked = self.rank(workbook)
        if not ranked:
            return None
        return ranked[0]

    def list_ids(self) -> list[str]:
        return [getattr(e, "id", type(e).__name__) for e in self._extractors]
