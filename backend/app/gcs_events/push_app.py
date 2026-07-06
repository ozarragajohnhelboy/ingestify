"""Standalone FastAPI app for Pub/Sub push → DB ingest (not mounted on main BT upload API)."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import get_settings
from app.gcs_events.router import router as gcs_events_router
from app.gcs_events.runtime import start_worker_runtime, stop_worker_runtime

logger = logging.getLogger(__name__)
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.ingestify_runtime = None
    app.state.ingestify_startup_error = None
    db_ok = bool((settings.database_url or "").strip())
    if not db_ok:
        app.state.ingestify_startup_error = "DATABASE_URL not configured"
        logger.warning("Pub/Sub push worker: database plotting DISABLED")
    else:
        try:
            app.state.ingestify_runtime = start_worker_runtime()
            logger.info("Pub/Sub push worker: ingestify runtime started")
        except Exception as exc:
            app.state.ingestify_startup_error = str(exc)
            logger.exception("Pub/Sub push worker: runtime startup failed")

    yield

    stop_worker_runtime()
    app.state.ingestify_runtime = None
    logger.info("Pub/Sub push worker shutdown")


app = FastAPI(
    title="BT Upload GCS Pub/Sub Push Worker",
    description="Receives Pub/Sub push notifications and plots GCS JSON/TRJ exports to PostgreSQL.",
    version="1.0.0",
    lifespan=lifespan,
)
app.include_router(gcs_events_router)
