"""Shared ingestify pipeline tuning (TRJ, BT, MetroCount)."""

import os

INGEST_CONCURRENCY = 64
TRJ_PARSE_PROCESSES = 64
# BT post-upload plot: keep GCS + DB work bounded (full INGEST_CONCURRENCY is for TRJ).
BT_PLOT_GCS_CONCURRENCY = int(os.getenv("BT_PLOT_GCS_CONCURRENCY", "") or 16)
BT_PLOT_PERSIST_CONCURRENCY = int(os.getenv("BT_PLOT_PERSIST_CONCURRENCY", "") or 16)

# Default path of the Rust ingest binary inside the Docker image
# (see backend/Dockerfile). No .env entry needed on any deployed server.
_DEFAULT_RUST_INGEST_BIN = "/usr/local/bin/ingest-worker"


def _env_bool(name: str, *, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    return str(raw).strip().lower() in {"1", "true", "yes"}


# ---------------------------------------------------------------------------
# Rust ingest — on by default everywhere. No .env setup required.
# Binary ships in the backend image at /usr/local/bin/ingest-worker.
# Worker count is capped so BT row COPY stays fast without exhausting Postgres.
# ---------------------------------------------------------------------------
RUST_INGEST_BIN = (os.getenv("RUST_INGEST_BIN") or _DEFAULT_RUST_INGEST_BIN).strip()
TRJ_RUST_INGEST_ENABLED = _env_bool("TRJ_RUST_INGEST_ENABLED", default=True)
# Deliverable tbl_deliv_* fact COPY after Python parse (fast async path in ingest-worker).
DELIVERABLE_RUST_FACT_COPY_ENABLED = _env_bool("DELIVERABLE_RUST_FACT_COPY_ENABLED", default=True)
# Optional: route deliverable parse through ingest-worker native Rust registry (off by default).
# Default path is in-process Python ExtractorRegistry + adapters under app/ingest/extractors/.
DELIVERABLE_RUST_EXTRACT_ENABLED = _env_bool("DELIVERABLE_RUST_EXTRACT_ENABLED", default=False)
# When true, pipeline never falls back to in-process Python extractors (Rust worker required).
DELIVERABLE_RUST_EXTRACT_REQUIRED = _env_bool("DELIVERABLE_RUST_EXTRACT_REQUIRED", default=False)
# Each worker keeps one Postgres connection. A pool of 64 overflowed max_connections
# ("sorry, too many clients already"). 16 is the highest default that still leaves
# room for the API pool and other clients. Override with RUST_INGEST_WORKERS.
_RUST_INGEST_AUTO_WORKERS = 16
RUST_INGEST_WORKERS = int(os.getenv("RUST_INGEST_WORKERS", "") or _RUST_INGEST_AUTO_WORKERS)

# InsertPubSub — still used for dim_job_trans headers + json_export (not fact rows).
INGEST_WORKER_THREADS = 32
INGEST_QUEUE_MAX_SIZE = 1_000_000
INGEST_BATCH_SIZE = 200
INGEST_FLUSH_INTERVAL_MS = 50
INGEST_MAX_RETRIES = 5
INGEST_RETRY_BACKOFF_MS = 100
