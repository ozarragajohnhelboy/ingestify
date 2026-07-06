"""Standalone ingestify runtime for the Pub/Sub worker (not shared with the web server)."""
from __future__ import annotations

import logging

from app.trj.ingestify.runtime import IngestifyRuntime, create_ingestify_runtime

logger = logging.getLogger(__name__)

_worker_runtime: IngestifyRuntime | None = None


def start_worker_runtime() -> IngestifyRuntime:
    global _worker_runtime
    if _worker_runtime is None:
        _worker_runtime = create_ingestify_runtime()
        logger.info("GCS Pub/Sub worker ingestify runtime started")
    return _worker_runtime


def stop_worker_runtime() -> None:
    global _worker_runtime
    if _worker_runtime is not None:
        _worker_runtime.close()
        _worker_runtime = None
        logger.info("GCS Pub/Sub worker ingestify runtime stopped")
