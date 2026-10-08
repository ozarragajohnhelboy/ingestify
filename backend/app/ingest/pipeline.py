"""Generic deliverable ingestion pipeline.

Upload → File Reader → Deliverable Detection → Extractor → Canonical Dataset
→ Validation → Database
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.loaders.star_schema import (
    _find_by_file_hash,
    _payload_row_count,
    _payload_status,
    load_canonical_dataset,
)
from app.ingest.model.canonical import CanonicalDataset
from app.ingest.readers import ReaderRegistry, RawWorkbook
from app.ingest.upload_safety import safe_upload_error
from app.ingest.validation import validate_dataset
from app.models.db import DelivJobTrans
from app.services.project_identity import parse_project_code

logger = logging.getLogger(__name__)


def _lightweight_deliv_type_from_workbook(workbook: RawWorkbook) -> str | None:
    """Header/sheet/filename fingerprint for detect — never re-parse the original file bytes."""
    headers = workbook.header_set()
    joined = " ".join(headers)
    sheet_names = " ".join(str(s.name or "").lower() for s in workbook.sheets)
    filename = str(getattr(workbook, "filename", "") or "").lower()

    # Filename is reliable for Synchro / Traffix exports when headers are generic.
    if "traffix" in filename or "traffix" in sheet_names or "traffix" in joined:
        return "Traffix"
    if "synchro" in filename or "synchro" in sheet_names or "synchro" in joined:
        return "Synchro"

    tmc_tokens = {
        "nbl", "nbt", "nbr", "nbu", "sbl", "sbt", "sbr", "sbu",
        "ebl", "ebt", "ebr", "ebu", "wbl", "wbt", "wbr", "wbu",
        "nl", "nt", "nr", "sl", "st", "sr", "el", "et", "er", "wl", "wt", "wr",
    }
    if headers & tmc_tokens:
        return "Turning Movement Count"
    if any(tok in joined for tok in ("bike", "ped", "ebike", "scooter", "moped")):
        return "Bikes and Peds"
    if "class" in headers or "class" in joined or "fhwa" in joined:
        return "ATR Volume"
    if "speed" in joined or "mph" in sheet_names:
        return "ATR Speed"
    if "volume" in joined or "vol" in sheet_names:
        return "ATR Volume"
    if "parking" in joined or "osp" in joined:
        return "Parking"
    return None


def _apply_location_hint(dataset: CanonicalDataset, location_index: str | None) -> None:
    from app.count_data.lookups import normalize_location_index

    ui = normalize_location_index(location_index)
    if ui:
        dataset.metadata.station_id = ui


def _resolved_deliverable_type(extractor: Any, workbook: RawWorkbook) -> str:
    """Prefer structure-aware type (e.g. CLS/VOL → ATR Volume) over static catalog type."""
    infer = getattr(extractor, "infer_deliverable_type", None)
    if callable(infer):
        try:
            inferred = infer(workbook)
            if inferred:
                return str(inferred)
        except Exception:
            pass
    return str(getattr(extractor, "deliverable_type", "") or "")


def _apply_deliv_type_override(
    dataset: CanonicalDataset,
    extractor: Any,
    workbook: RawWorkbook,
    deliv_type_override: str | None,
) -> None:
    """Apply UI type override, but don't let detect's static default clobber inferred type."""
    override = str(deliv_type_override or "").strip()
    if not override:
        return
    static_type = str(getattr(extractor, "deliverable_type", "") or "").strip()
    inferred = _resolved_deliverable_type(extractor, workbook)
    # Upload flow echoes detect → often the adapter's static type (ATR Speed for
    # nds_adt_speed). Keep CLS/VOL-derived ATR Volume instead of mislabeling.
    if override == static_type and inferred and inferred != static_type:
        dataset.metadata.deliverable_type = inferred
        return
    dataset.metadata.deliverable_type = override


@dataclass(slots=True)
class IngestResult:
    ok: bool
    filename: str
    size_bytes: int
    file_hash: str
    project_code: str | None = None
    deliv_type_name: str | None = None
    parsed_format: str | None = None
    extractor_id: str | None = None
    confidence: float | None = None
    ingest_id: str | None = None
    study_id: str | None = None
    fact_count: int | None = None
    etl_status: str | None = None
    etl_message: str | None = None
    location_index: str | None = None
    project_id: str | None = None
    loc_id: str | None = None
    warnings: list[str] = field(default_factory=list)
    error: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "uploaded_filename": self.filename,
            "size_bytes": self.size_bytes,
            "project_code": self.project_code,
            "deliv_type_name": self.deliv_type_name,
            "parsed_format": self.parsed_format,
            "extractor_id": self.extractor_id,
            "location_index": self.location_index,
            "ingest_id": self.ingest_id,
            "study_id": self.study_id,
            "fact_count": self.fact_count,
            "etl_status": self.etl_status,
            "etl_message": self.etl_message,
            "project_id": self.project_id,
            "loc_id": self.loc_id,
            "error": self.error,
        }


class IngestPipeline:
    def __init__(
        self,
        *,
        readers: ReaderRegistry | None = None,
        extractors: ExtractorRegistry | None = None,
    ) -> None:
        self.readers = readers or ReaderRegistry()
        self.extractors = extractors or ExtractorRegistry()

    def read(self, filename: str, payload: bytes, *, detect_only: bool = False) -> RawWorkbook:
        return self.readers.read(filename, payload, detect_only=detect_only)

    def _rank_extractors(
        self,
        workbook: RawWorkbook,
        *,
        extractor_hints: list[str] | None = None,
        strict_hints: bool = False,
        fast_rank: bool = False,
    ) -> list[tuple[Any, float]]:
        if extractor_hints:
            ranked = self.extractors.rank_hinted(
                workbook,
                extractor_hints,
                strict=strict_hints,
            )
            if not ranked and fast_rank:
                skip = frozenset(str(h or "").strip() for h in extractor_hints if h)
                ranked = self.extractors.rank_fast(workbook, skip_ids=skip)
        elif fast_rank:
            ranked = self.extractors.rank_fast(workbook)
        else:
            ranked = self.extractors.rank(workbook)
        if not ranked:
            return []
        # Skip expensive MPH workbook scans during lightweight validation/suggest.
        if fast_rank or strict_hints:
            return ranked
        # Deliverables: MPH Input Data is the complete raw speed+volume table.
        # Use only nds_adt_speed so config/legacy parsers cannot also ingest SPD/VOL/CLS.
        try:
            from app.ingest.extractors.adapters.nds_adt_speed import workbook_has_mph_input

            if workbook_has_mph_input(workbook):
                preferred = [(ext, conf) for ext, conf in ranked if ext.id == "nds_adt_speed"]
                if preferred:
                    return preferred
        except Exception:
            pass
        return ranked

    @staticmethod
    def _workbook_for_extract(workbook: RawWorkbook, *, extractor_id: str) -> RawWorkbook:
        """
        When MPH Input Data exists, non-NDS extractors only see MPH sheets.

        nds_adt_speed keeps the full workbook so it can harvest study metadata from
        SPD/VOL/CLS preambles while still skipping those sheets for observations.
        """
        if extractor_id == "nds_adt_speed":
            return workbook
        try:
            from app.ingest.extractors.adapters.nds_adt_speed import (
                mph_only_workbook,
                workbook_has_mph_input,
            )

            if workbook_has_mph_input(workbook):
                return mph_only_workbook(workbook)
        except Exception:
            pass
        return workbook

    def detect(
        self,
        workbook: RawWorkbook,
        *,
        extractor_hints: list[str] | None = None,
        strict_hints: bool = False,
        fast_rank: bool = False,
    ) -> dict[str, Any]:
        ranked = self._rank_extractors(
            workbook,
            extractor_hints=extractor_hints,
            strict_hints=strict_hints,
            fast_rank=fast_rank,
        )
        if not ranked:
            return {"ok": False, "error": "No matching deliverable extractor for table structure."}
        extractor, confidence = ranked[0]
        deliv_type = _resolved_deliverable_type(extractor, workbook)
        # Header fingerprint only — never re-parse original file bytes during detect.
        # Legacy's static type is a placeholder; prefer fingerprint when available.
        if extractor.id == "legacy_parse_adapter" or not deliv_type:
            inferred = _lightweight_deliv_type_from_workbook(workbook)
            if inferred:
                deliv_type = inferred
        return {
            "ok": True,
            "extractor_id": extractor.id,
            "deliv_type_name": deliv_type,
            "confidence": confidence,
            "parsed_format": workbook.source_kind,
            # Cap candidates — avoid extra infer_deliverable_type work under load.
            "candidates": [
                {
                    "extractor_id": ext.id,
                    "confidence": conf,
                    "deliverable_type": getattr(ext, "deliverable_type", None),
                }
                for ext, conf in ranked[:3]
            ],
        }

    @staticmethod
    def _try_extract_manual_template_workbook(
        workbook: RawWorkbook,
        *,
        project_hint: str | None,
    ) -> tuple[CanonicalDataset, float, str] | None:
        from pathlib import Path

        if Path(str(workbook.filename or "")).suffix.lower() != ".csv":
            return None
        payload = workbook.payload
        if not payload:
            return None
        from app.deliverable.manual_template_parse import (
            count_manual_template_plottable_rows,
            empty_universal_manual_template_error,
            parse_manual_template_file,
        )
        from app.ingest.extractors.adapters.parsed_bridge import canonical_from_parsed

        if count_manual_template_plottable_rows(workbook.filename, payload) is None:
            return None
        empty_err = empty_universal_manual_template_error(workbook.filename, payload)
        if empty_err:
            raise ValueError(empty_err)
        try:
            parsed = parse_manual_template_file(workbook.filename, payload, project_hint)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        dataset = canonical_from_parsed(
            parsed,
            filename=workbook.filename,
            extractor_id="manual_template",
            project_hint=project_hint,
        )
        return dataset, 0.95, "manual_template"

    def extract(
        self,
        workbook: RawWorkbook,
        *,
        project_hint: str | None = None,
        deliv_type_override: str | None = None,
        extractor_hints: list[str] | None = None,
    ) -> tuple[CanonicalDataset, float, str]:
        manual = self._try_extract_manual_template_workbook(workbook, project_hint=project_hint)
        if manual is not None:
            return manual

        ranked = self._rank_extractors(
            workbook,
            extractor_hints=extractor_hints,
            strict_hints=bool(extractor_hints),
        )
        if extractor_hints:
            # Always allow non-hinted fallbacks after hinted attempts so upload can plot
            # when detect-time structure differs slightly from the full workbook.
            hinted_ids = {getattr(ext, "id", None) for ext, _ in ranked}
            for ext, conf in self._rank_extractors(workbook):
                if getattr(ext, "id", None) in hinted_ids:
                    continue
                ranked.append((ext, conf))
        if not ranked:
            raise ValueError("No matching deliverable extractor for table structure.")

        errors: list[str] = []
        for extractor, confidence in ranked:
            extract_workbook = self._workbook_for_extract(workbook, extractor_id=extractor.id)
            try:
                dataset = extractor.extract(extract_workbook, project_hint=project_hint)
            except Exception as exc:
                errors.append(f"{extractor.id}: {exc}")
                continue
            _apply_deliv_type_override(dataset, extractor, workbook, deliv_type_override)
            return dataset, confidence, extractor.id

        detail = "; ".join(errors[:3]) if errors else "unknown error"
        raise ValueError(f"All matching extractors failed. {detail}")

    def run(
        self,
        db: Session,
        *,
        filename: str,
        payload: bytes,
        project_code: str | None,
        created_by: str | None,
        deliv_type_override: str | None = None,
        location_index: str | None = None,
        movement_override: str | None = None,
        extractor_hints: list[str] | None = None,
        allow_duplicate_reingest: bool = False,
    ) -> IngestResult:
        name = str(filename or "").strip()
        file_hash = hashlib.sha256(payload).hexdigest().lower()
        size = len(payload)
        if not name:
            return IngestResult(ok=False, filename="", size_bytes=size, file_hash=file_hash, error="Missing filename.")

        existing = None if allow_duplicate_reingest else _find_by_file_hash(db, file_hash)
        if existing and _payload_status(existing) == "LOADED":
            study = db.scalars(
                select(DelivJobTrans).where(DelivJobTrans.trans_id == existing.trans_id)
            ).first()
            return IngestResult(
                ok=True,
                filename=name,
                size_bytes=size,
                file_hash=file_hash,
                ingest_id=str(existing.trans_id),
                study_id=str(study.job_txn_id) if study else None,
                fact_count=_payload_row_count(existing),
                etl_status="duplicate",
                etl_message="File already ingested (same SHA-256 hash).",
            )

        try:
            workbook = self.read(name, payload)
            dataset, confidence, extractor_id = self.extract(
                workbook,
                project_hint=project_code,
                deliv_type_override=deliv_type_override,
                extractor_hints=extractor_hints,
            )
            from app.deliverable.prn_movement import apply_deliverable_prn_movement

            apply_deliverable_prn_movement(
                dataset,
                filename=name,
                movement_override=movement_override,
            )
            validation = validate_dataset(dataset)
            if not validation.ok:
                return IngestResult(
                    ok=False,
                    filename=name,
                    size_bytes=size,
                    file_hash=file_hash,
                    extractor_id=extractor_id,
                    confidence=confidence,
                    error="; ".join(validation.errors),
                    warnings=validation.warnings,
                )

            _apply_location_hint(dataset, location_index)

            code = parse_project_code(project_code or dataset.metadata.project_id or name)
            if not code:
                return IngestResult(
                    ok=False,
                    filename=name,
                    size_bytes=size,
                    file_hash=file_hash,
                    error="Could not resolve project code from Project ID or file contents.",
                )

            loaded = load_canonical_dataset(
                db,
                dataset=dataset,
                filename=name,
                file_hash=file_hash,
                file_size=size,
                created_by=created_by,
                project_code=code,
                location_index=location_index,
                allow_duplicate_reingest=allow_duplicate_reingest,
            )
            from app.count_data.lookups import resolve_deliv_location_index

            resolved_loc_index = resolve_deliv_location_index(
                ui_location_index=location_index,
                station_id=dataset.metadata.station_id,
                intersection_int_id=dataset.metadata.intersection_int_id,
                node_id=dataset.metadata.node_id,
                segment_id=dataset.metadata.segment_id,
                location_on=dataset.metadata.location_on,
            )
            return IngestResult(
                ok=bool(loaded.get("ok")),
                filename=name,
                size_bytes=size,
                file_hash=file_hash,
                project_code=code,
                deliv_type_name=dataset.metadata.deliverable_type,
                parsed_format=dataset.source_format,
                extractor_id=extractor_id,
                confidence=confidence,
                ingest_id=loaded.get("ingest_id"),
                study_id=loaded.get("study_id"),
                fact_count=loaded.get("fact_count"),
                etl_status=loaded.get("status"),
                etl_message=loaded.get("message"),
                location_index=resolved_loc_index,
                project_id=loaded.get("proj_id"),
                loc_id=loaded.get("loc_id"),
                warnings=validation.warnings,
                error=None if loaded.get("ok") else loaded.get("message"),
            )
        except Exception as exc:
            logger.warning("Ingest failed for %s: %s", name, exc, exc_info=True)
            # Caller owns transaction boundaries (batch uploads use per-file savepoints).
            return IngestResult(
                ok=False,
                filename=name,
                size_bytes=size,
                file_hash=file_hash,
                error=safe_upload_error(exc),
            )


# Module-level singleton for API layer
_pipeline: IngestPipeline | None = None


def get_pipeline(*, reload: bool = False) -> IngestPipeline:
    """Return the shared ingest pipeline (reloads extractor configs when reload=True)."""
    global _pipeline
    if reload or _pipeline is None:
        _pipeline = IngestPipeline()
    return _pipeline
