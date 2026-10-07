"""Keep a pool of long-lived Rust `ingest-worker` processes.

Simple picture:
- At startup, Python can start several copies of the Rust binary.
- Each copy stays alive and waits for jobs on stdin.
- When we have work, we send one JSON line and read one JSON answer.
- The same workers are shared by TRJ, BT, and MetroCount.

See `backend/rust-ingest/README.md` for a beginner-friendly walkthrough.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import threading
from pathlib import Path
from typing import Any

from app import ingest_config

logger = logging.getLogger(__name__)

_JOB_TIMEOUT_S = 300.0
_STARTUP_TIMEOUT_S = 10.0


def resolve_binary_path() -> str | None:
    """Return the ingest-worker path if it exists (default: Docker install path)."""
    configured = ingest_config.RUST_INGEST_BIN
    if configured:
        return configured if shutil.which(configured) or Path(configured).is_file() else None
    return shutil.which("ingest-worker")


class _RustIngestWorker:
    """One persistent `ingest-worker` process. Requests are serialized per
    worker (one job in flight at a time) — parallelism comes from running
    several workers in the pool, not from pipelining a single process's
    stdin/stdout.
    """

    def __init__(self, binary_path: str, pool_size: int) -> None:
        self._binary_path = binary_path
        # Told to each worker process so it can divide the host's CPU cores
        # by the pool size instead of each one greedily sizing its rayon
        # thread pool to *all* cores (see rust-ingest/src/main.rs).
        self._pool_size = max(1, pool_size)
        self._process: asyncio.subprocess.Process | None = None
        self._lock = asyncio.Lock()

    async def _ensure_started(self) -> asyncio.subprocess.Process:
        if self._process is not None and self._process.returncode is None:
            return self._process
        env = {**os.environ, "RUST_INGEST_TOTAL_WORKERS": str(self._pool_size)}
        self._process = await asyncio.create_subprocess_exec(
            self._binary_path,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        return self._process

    async def submit(self, job_payload: dict[str, Any]) -> dict[str, Any] | None:
        async with self._lock:
            try:
                process = await asyncio.wait_for(self._ensure_started(), timeout=_STARTUP_TIMEOUT_S)
                line = (json.dumps(job_payload) + "\n").encode("utf-8")
                assert process.stdin is not None and process.stdout is not None
                process.stdin.write(line)
                await process.stdin.drain()
                job_timeout = float(job_payload.get("timeout_seconds") or _JOB_TIMEOUT_S)
                raw_result = await asyncio.wait_for(process.stdout.readline(), timeout=job_timeout)
            except (OSError, asyncio.TimeoutError, AssertionError) as exc:
                logger.warning("Rust ingest worker unavailable, falling back to Python: %s", exc)
                await self._kill()
                return None

            if not raw_result:
                stderr_tail = await self._drain_stderr()
                logger.warning(
                    "Rust ingest worker closed its output unexpectedly, falling back to Python: %s",
                    stderr_tail,
                )
                await self._kill()
                return None

        try:
            return json.loads(raw_result.decode("utf-8").strip())
        except ValueError as exc:
            logger.warning("Rust ingest worker returned unparseable output: %s", exc)
            return None

    async def _drain_stderr(self) -> str:
        if self._process is None or self._process.stderr is None:
            return ""
        try:
            data = await asyncio.wait_for(self._process.stderr.read(4096), timeout=1.0)
            return data.decode("utf-8", errors="replace")
        except (OSError, asyncio.TimeoutError):
            return ""

    async def _kill(self) -> None:
        process, self._process = self._process, None
        if process is None or process.returncode is not None:
            return
        try:
            process.kill()
            await process.wait()
        except OSError:
            pass

    async def close(self) -> None:
        async with self._lock:
            await self._kill()


class _RustIngestPool:
    """Fixed-size pool of persistent worker processes, acquired round-robin
    via a free-list queue so concurrent Python ingest tasks can each hold a
    worker without spawning a new process per file.
    """

    def __init__(self, binary_path: str, size: int) -> None:
        size = max(1, size)
        self._workers = [_RustIngestWorker(binary_path, pool_size=size) for _ in range(size)]
        self._free: asyncio.Queue[_RustIngestWorker] = asyncio.Queue()
        for worker in self._workers:
            self._free.put_nowait(worker)

    async def submit(self, job_payload: dict[str, Any]) -> dict[str, Any] | None:
        worker = await self._free.get()
        try:
            return await worker.submit(job_payload)
        finally:
            self._free.put_nowait(worker)

    async def close(self) -> None:
        await asyncio.gather(*(worker.close() for worker in self._workers), return_exceptions=True)


_pool_lock = threading.Lock()
_pool: _RustIngestPool | None = None
# FastAPI's running loop — sync callers (BT/MC plot threads, TRJ publish)
# schedule onto this loop via run_coroutine_threadsafe so the pool's
# asyncio.Queue / subprocess pipes stay on a single event loop.
_main_loop: asyncio.AbstractEventLoop | None = None


def bind_loop(loop: asyncio.AbstractEventLoop) -> None:
    """Call once from app lifespan so sync publish paths can reach the pool."""
    global _main_loop
    _main_loop = loop


def _get_pool() -> _RustIngestPool | None:
    global _pool
    binary_path = resolve_binary_path()
    if not binary_path:
        return None
    with _pool_lock:
        if _pool is None:
            size = max(1, int(ingest_config.RUST_INGEST_WORKERS))
            _pool = _RustIngestPool(binary_path, size)
        return _pool


async def submit_job(job_payload: dict[str, Any]) -> dict[str, Any] | None:
    """Submit one job to the shared worker pool (async callers)."""
    pool = _get_pool()
    if pool is None:
        return None
    return await pool.submit(job_payload)


def submit_job_sync(job_payload: dict[str, Any]) -> dict[str, Any] | None:
    """Submit from a sync/thread context without creating a second event loop.

    Uses the app loop bound at startup when available; otherwise falls back
    to ``asyncio.run`` (tests / one-off scripts with no running FastAPI loop).
    """
    loop = _main_loop
    if loop is not None and loop.is_running():
        future = asyncio.run_coroutine_threadsafe(submit_job(job_payload), loop)
        try:
            job_timeout = float(job_payload.get("timeout_seconds") or _JOB_TIMEOUT_S)
            return future.result(timeout=job_timeout + 30.0)
        except Exception as exc:
            logger.warning("Rust ingest sync submit failed: %s", exc)
            return None
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is not None:
        # Already inside an async context — caller should use submit_job.
        raise RuntimeError("submit_job_sync called from a running event loop; use await submit_job(...)")
    return asyncio.run(submit_job(job_payload))


async def stop_pool() -> None:
    """Best-effort shutdown hook — call once from app teardown."""
    global _pool, _main_loop
    with _pool_lock:
        pool, _pool = _pool, None
    _main_loop = None
    if pool is not None:
        await pool.close()
