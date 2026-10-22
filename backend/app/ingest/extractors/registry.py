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
        )
        from app.ingest.extractors.adapters.nycdot_grid import (
            NycdotBikesEbikesGridAdapter,
            NycdotPedsGridAdapter,
            NycdotTmcGridAdapter,
            NycdotVolumeAdapter,
        )
        from app.ingest.extractors.adapters.nycdot_peds_masterlist import NycdotPedsMasterlistAdapter
        from app.ingest.extractors.adapters.nyc_vehicle_class import NycVehicleClassAdapter
        from app.ingest.extractors.adapters.prn_fixed_width import PrnFixedWidthAdapter

        self._extractors.append(Ms3PedCrosswalkAdapter())
        self._extractors.append(LaOdPedsBikesAdapter())
        self._extractors.append(NdsScreenlineBikesPedsAdapter())
        self._extractors.append(NdsAverageDailyAdapter())
        self._extractors.append(NdsAdtSpeedAdapter())
        self._extractors.append(CodDroneTripGenAdapter())
        self._extractors.append(CodGapStudyAdapter())
        self._extractors.append(NycdotTmcGridAdapter())
        self._extractors.append(NycdotPedsGridAdapter())
        self._extractors.append(NycdotPedsMasterlistAdapter())
        self._extractors.append(NycdotBikesEbikesGridAdapter())
        self._extractors.append(NycdotVolumeAdapter())
        self._extractors.append(NycVehicleClassAdapter())
        self._extractors.append(PrnFixedWidthAdapter())
        self._extractors.append(LegacyParseAdapter())

    def register(self, extractor: DeliverableExtractor) -> None:
        self._extractors.append(extractor)

    def get(self, extractor_id: str) -> DeliverableExtractor | None:
        needle = str(extractor_id or "").strip()
        if not needle:
            return None
        for ext in self._extractors:
            if getattr(ext, "id", None) == needle:
                return ext
        return None

    def rank_hinted(
        self,
        workbook: RawWorkbook,
        hint_ids: list[str],
        *,
        strict: bool = False,
    ) -> list[tuple[DeliverableExtractor, float]]:
        """Try hinted extractors first.

        When ``strict`` is True and no hint matches, return empty (do not scan
        every extractor). Used for upload-time study-type validation.
        """
        if _is_unknown_safe_gap_computation(workbook):
            return []
        hinted: list[tuple[float, int, DeliverableExtractor]] = []
        seen: set[str] = set()
        for extractor_id in hint_ids:
            needle = str(extractor_id or "").strip()
            if not needle or needle in seen:
                continue
            seen.add(needle)
            ext = self.get(needle)
            if ext is None:
                continue
            try:
                confidence = float(ext.matches(workbook) or 0.0)
            except Exception:
                continue
            if confidence < _min_confidence(ext):
                continue
            hinted.append((confidence, int(getattr(ext, "priority", 0)), ext))
        if hinted:
            hinted.sort(key=lambda item: (round(item[0], 2), item[1]), reverse=True)
            return [(ext, conf) for conf, _pri, ext in hinted]
        if strict:
            return []
        return self.rank(workbook)

    def rank_fast(
        self,
        workbook: RawWorkbook,
        *,
        skip_ids: frozenset[str] | None = None,
        max_evaluations: int = 24,
    ) -> list[tuple[DeliverableExtractor, float]]:
        """Priority-ordered detect for validation/suggest — avoids scanning every plugin.

        Never falls back to legacy_parse_adapter. Legacy is only used when the UI
        study type explicitly hints it as the selected parser.
        """
        if _is_unknown_safe_gap_computation(workbook):
            return []
        skipped = set(skip_ids or frozenset())
        # Exclude legacy from automatic ranking — it is not a catch-all fallback.
        skipped.add("legacy_parse_adapter")
        ordered = sorted(
            self._extractors,
            key=lambda ext: (int(getattr(ext, "priority", 0)), getattr(ext, "id", "")),
            reverse=True,
        )
        ranked: list[tuple[float, int, DeliverableExtractor]] = []
        evaluated = 0
        for ext in ordered:
            ext_id = str(getattr(ext, "id", "") or "")
            if ext_id in skipped:
                continue
            evaluated += 1
            if evaluated > max_evaluations:
                break
            try:
                confidence = float(ext.matches(workbook) or 0.0)
            except Exception:
                continue
            if confidence < _min_confidence(ext):
                continue
            priority = int(getattr(ext, "priority", 0))
            ranked.append((confidence, priority, ext))
            if confidence >= 0.75 and priority >= 40:
                break
        if not ranked:
            return []
        ranked.sort(key=lambda item: (round(item[0], 2), item[1]), reverse=True)
        return [(ext, conf) for conf, _pri, ext in ranked]

    def rank(self, workbook: RawWorkbook) -> list[tuple[DeliverableExtractor, float]]:
        """Return extractors above min confidence, best first (confidence then priority).

        Excludes legacy_parse_adapter — it must not act as a catch-all fallback.
        Use extractor hints when a study type explicitly maps to legacy.
        """
        if _is_unknown_safe_gap_computation(workbook):
            return []
        ranked: list[tuple[float, int, DeliverableExtractor]] = []
        for ext in self._extractors:
            if getattr(ext, "id", None) == "legacy_parse_adapter":
                continue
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


def _is_unknown_safe_gap_computation(workbook: RawWorkbook) -> bool:
    from app.ingest.extractors.adapters.cod_gap_study import is_safe_gap_computation_workbook

    try:
        return is_safe_gap_computation_workbook(workbook)
    except Exception:
        return False
