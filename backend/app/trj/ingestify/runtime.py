"""Ingestify TRJ runtime — asyncpg worker, InsertPubSub, parse pool."""
from __future__ import annotations

import asyncio
import logging
import os
import threading
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from typing import Any

from app.config import get_settings
from app.db_asyncpg import sqlalchemy_url_to_asyncpg_dsn
from app.queues.insert_pubsub import InsertPubSub
from app import ingest_config
from app.workers.asyncpg_db_worker import AsyncpgDatabaseWorker

logger = logging.getLogger(__name__)

_runtime_lock = threading.Lock()
_runtime: IngestifyRuntime | None = None


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


@dataclass
class IngestifyRuntime:
    db_worker: AsyncpgDatabaseWorker
    pubsub: InsertPubSub
    parse_pool: ProcessPoolExecutor
    startup_error: str | None = None

    def close(self) -> None:
        try:
            self.pubsub.stop(drain=True)
        except Exception:
            logger.exception("InsertPubSub stop failed")
        try:
            self.db_worker.close()
        except Exception:
            logger.exception("AsyncpgDatabaseWorker close failed")
        try:
            self.parse_pool.shutdown(wait=True, cancel_futures=False)
        except Exception:
            logger.exception("Parse pool shutdown failed")


def create_ingestify_runtime() -> IngestifyRuntime:
    settings = get_settings()
    dsn = sqlalchemy_url_to_asyncpg_dsn(settings.database_url or "")
    if not dsn:
        raise RuntimeError("DATABASE_URL is required for ingestify TRJ pipeline")

    db_worker = AsyncpgDatabaseWorker(
        dsn=dsn,
        schema=settings.db_schema,
        min_conn=_env_int("TRJ_INGESTIFY_DB_MIN_CONN", 2),
        max_conn=_env_int("TRJ_INGESTIFY_DB_MAX_CONN", 12),
        batch_page_size=_env_int("TRJ_INGESTIFY_DB_BATCH_PAGE_SIZE", 250),
        statement_timeout_ms=_env_int("TRJ_INGESTIFY_DB_STATEMENT_TIMEOUT_MS", 15000),
        lock_timeout_ms=_env_int("TRJ_INGESTIFY_DB_LOCK_TIMEOUT_MS", 2000),
        synchronous_commit=os.getenv("TRJ_INGESTIFY_DB_SYNCHRONOUS_COMMIT", "off"),
    )
    pubsub = InsertPubSub(
        db_worker=db_worker,
        worker_threads=ingest_config.INGEST_WORKER_THREADS,
        queue_max_size=ingest_config.INGEST_QUEUE_MAX_SIZE,
        batch_size=ingest_config.INGEST_BATCH_SIZE,
        flush_interval_ms=ingest_config.INGEST_FLUSH_INTERVAL_MS,
        max_retries=ingest_config.INGEST_MAX_RETRIES,
        retry_backoff_ms=ingest_config.INGEST_RETRY_BACKOFF_MS,
    )
    pubsub.start()
    parse_workers = ingest_config.TRJ_PARSE_PROCESSES or max(2, (os.cpu_count() or 4))
    parse_pool = ProcessPoolExecutor(max_workers=parse_workers)
    return IngestifyRuntime(db_worker=db_worker, pubsub=pubsub, parse_pool=parse_pool)


def get_ingestify_runtime() -> IngestifyRuntime:
    global _runtime
    with _runtime_lock:
        if _runtime is None:
            _runtime = create_ingestify_runtime()
        if _runtime.startup_error:
            raise RuntimeError(_runtime.startup_error)
        return _runtime


def start_ingestify_runtime(app: Any) -> None:
    app.state.ingestify_runtime = None
    app.state.ingestify_startup_error = None
    try:
        runtime = create_ingestify_runtime()
        app.state.ingestify_runtime = runtime
        global _runtime
        with _runtime_lock:
            _runtime = runtime
        # Bind the Rust worker pool to this event loop so sync BT/MC/TRJ
        # publish threads can submit via run_coroutine_threadsafe.
        from app.services import rust_ingest_bridge

        try:
            rust_ingest_bridge.bind_loop(asyncio.get_running_loop())
        except RuntimeError:
            pass
        logger.info("TRJ ingest runtime started")
    except Exception as exc:
        # Preserve root cause (e.g. asyncpg connection refused) for API 503 messages.
        detail = str(exc) or exc.__class__.__name__
        app.state.ingestify_startup_error = detail
        logger.exception("TRJ ingest runtime startup failed: %s", detail)


def stop_ingestify_runtime(app: Any) -> None:
    runtime: IngestifyRuntime | None = getattr(app.state, "ingestify_runtime", None)
    if runtime is not None:
        runtime.close()
    global _runtime
    with _runtime_lock:
        if _runtime is not None:
            _runtime.close()
            _runtime = None

    from app.trj.ingestify import rust_bridge

    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    loop.create_task(rust_bridge.stop_rust_pool())


def build_trj_form_from_bytes_worker(
    filename: str,
    file_bytes: bytes,
    created_by: str,
    include_raw_segment_b64: bool,
) -> Any:
    from app.trj.ingestify.trj_parser import build_trj_upload_form

    return build_trj_upload_form(
        filename=filename,
        file_bytes=file_bytes,
        created_by=created_by,
        include_raw_segment_b64=include_raw_segment_b64,
    )
