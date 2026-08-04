"""Adapter: reuse existing specialized parsers for non-tabular / complex layouts.

New client templates should prefer config JSON extractors. This adapter exists so
PRN / MetroCount / Synchro edge cases keep working without rewriting the pipeline.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from app.deliverable.deliverable_parse import parse_deliverable_file
from app.count_data.lookups import sync_obs_movement
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.readers import RawWorkbook


class LegacyParseAdapter:
    id = "legacy_parse_adapter"
    deliverable_type = "Other Final Deliverable"
    priority = 10  # last resort vs config plugins
    min_confidence = 0.25

    def matches(self, workbook: RawWorkbook) -> float:
        # Detect-only workbooks intentionally omit payload to prevent full-file reparse.
        # Excel/CSV can still be fingerprinted from normalized sheets.
        if workbook.source_kind == "text":
            return 0.45 if workbook.payload is not None or workbook.sheets else 0.0
        # Low score so any matching config plugin wins detection
        if workbook.source_kind in {"csv", "excel"}:
            return 0.30 if workbook.sheets else 0.0
        return 0.0

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        if not workbook.payload:
            raise ValueError("Legacy adapter requires original file bytes")

        parsed = parse_deliverable_file(
            filename=workbook.filename,
            payload=workbook.payload,
            project_code_hint=project_hint,
        )
        summary = parsed.parse_summary or {}
        from app.count_data.transformers import transform_parsed_deliverable

        source_file = Path(workbook.filename).name
        meta = StudyMetadata(
            deliverable_type=parsed.deliv_type_name,
            project_id=parsed.project_code or project_hint,
            intersection_int_id=parsed.location_index,
            interval_min=parsed.interval_minutes,
            study_date=parsed.study_date,
            station_id=(summary.get("meta") or {}).get("site_id"),
            location_on=(summary.get("meta") or {}).get("site_name"),
            source_file=source_file,
            worksheet=(summary.get("sheet") or summary.get("worksheet")),
        )

        observations: list[Observation] = []
        worksheets: set[str] = set()
        for row in transform_parsed_deliverable(parsed):
            worksheet = row.worksheet or meta.worksheet
            if worksheet:
                worksheets.add(str(worksheet))
            obs = Observation(
                obs_timestamp=row.obs_timestamp,
                metric=row.metric_name,
                value=row.value if isinstance(row.value, Decimal) else Decimal(str(row.value)),
                movement=row.movement_code,
                vehicle_class=row.class_code,
                fhwa_class_number=row.fhwa_class_number,
                worksheet=worksheet,
                source_file=row.source_file or source_file,
            )
            sync_obs_movement(obs)
            observations.append(obs)
        if not observations:
            raise ValueError(
                f"Legacy adapter produced no observations for {Path(workbook.filename).name} "
                f"(parsed format={summary.get('format')!r}). "
                "File may need a config plugin under ingest/extractors/configs/."
            )

        if len(worksheets) == 1:
            meta.worksheet = next(iter(worksheets))
        meta.extras["worksheets"] = sorted(worksheets)

        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=str(summary.get("format") or workbook.source_kind),
            extractor_id=self.id,
        )
