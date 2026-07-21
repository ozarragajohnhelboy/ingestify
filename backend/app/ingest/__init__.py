"""Plugin-based deliverable ingestion (readers + extractors + canonical model)."""

from app.ingest.pipeline import IngestPipeline, IngestResult, get_pipeline

__all__ = ["IngestPipeline", "IngestResult", "get_pipeline"]
