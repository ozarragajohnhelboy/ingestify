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


def _detected_cpu_count() -> int:
    """How many CPU cores this process can actually use.

    Prefer sched_getaffinity (respects Docker/cgroup CPU limits). Fall back
    to os.cpu_count() on Windows where affinity is not available.
    """
    try:
        return len(os.sched_getaffinity(0))  # type: ignore[attr-defined]
    except AttributeError:
        return os.cpu_count() or 1


def _env_bool(name: str, *, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    return str(raw).strip().lower() in {"1", "true", "yes"}


# ---------------------------------------------------------------------------
# Rust ingest — on by default everywhere. No .env setup required.
# Binary ships in the backend image at /usr/local/bin/ingest-worker.
# Worker count auto-sizes to this machine's CPU cores.
# ---------------------------------------------------------------------------
RUST_INGEST_BIN = (os.getenv("RUST_INGEST_BIN") or _DEFAULT_RUST_INGEST_BIN).strip()
TRJ_RUST_INGEST_ENABLED = _env_bool("TRJ_RUST_INGEST_ENABLED", default=True)
_RUST_INGEST_AUTO_WORKERS = max(1, min(INGEST_CONCURRENCY, _detected_cpu_count()))
RUST_INGEST_WORKERS = int(os.getenv("RUST_INGEST_WORKERS", "") or _RUST_INGEST_AUTO_WORKERS)

# InsertPubSub — still used for dim_job_trans headers + json_export (not fact rows).
INGEST_WORKER_THREADS = 32
INGEST_QUEUE_MAX_SIZE = 1_000_000
INGEST_BATCH_SIZE = 200
INGEST_FLUSH_INTERVAL_MS = 50
INGEST_MAX_RETRIES = 5
INGEST_RETRY_BACKOFF_MS = 100
