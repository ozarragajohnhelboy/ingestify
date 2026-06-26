"""Bounded insert queue with multi-consumer asyncpg batch inserts (ingestify_v2 parity)."""
from __future__ import annotations

import queue
import threading
import time
from concurrent.futures import Future
from dataclasses import dataclass
from typing import Any, Optional

from app.workers.asyncpg_db_worker import AsyncpgDatabaseWorker

_SENTINEL = object()


@dataclass
class InsertEvent:
    record: Any
    attempts: int = 0
    available_at: float = 0.0
    future: Optional[Future[None]] = None


class InsertPubSub:
    def __init__(
        self,
        db_worker: AsyncpgDatabaseWorker,
        worker_threads: int = 8,
        queue_max_size: int = 200_000,
        batch_size: int = 5000,
        flush_interval_ms: int = 50,
        max_retries: int = 3,
        retry_backoff_ms: int = 50,
    ) -> None:
        if worker_threads < 1:
            raise ValueError("worker_threads must be >= 1")
        if batch_size < 1:
            raise ValueError("batch_size must be >= 1")
        self._db_worker = db_worker
        self._worker_threads = worker_threads
        self._batch_size = batch_size
        self._flush_interval_s = flush_interval_ms / 1000.0
        self._max_retries = max_retries
        self._retry_backoff_ms = retry_backoff_ms
        self._queue: queue.Queue[InsertEvent | object] = queue.Queue(maxsize=queue_max_size)
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []
        self._metrics_lock = threading.Lock()
        self._drain_lock = threading.Lock()
        self._drain_cv = threading.Condition(self._drain_lock)
        self._inflight = 0
        self._published = 0
        self._written = 0
        self._failed = 0
        self._retried = 0

    def start(self) -> None:
        if self._threads:
            return
        self._db_worker.start()
        self._stop.clear()
        for idx in range(self._worker_threads):
            t = threading.Thread(target=self._worker_loop, name=f"ingestify-insert-{idx}", daemon=True)
            t.start()
            self._threads.append(t)

    @property
    def is_running(self) -> bool:
        return any(t.is_alive() for t in self._threads)

    def stop(self, drain: bool = True, join_timeout_s: float = 15.0) -> None:
        if not self._threads:
            return
        self._stop.set()
        if drain:
            deadline = time.monotonic() + join_timeout_s
            with self._drain_cv:
                while (not self._queue.empty()) or self._inflight > 0:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    self._drain_cv.wait(timeout=min(0.05, remaining))
        for _ in self._threads:
            self._queue.put(_SENTINEL)
        deadline = time.monotonic() + join_timeout_s
        for t in self._threads:
            t.join(timeout=max(0.0, deadline - time.monotonic()))
        self._threads.clear()

    def publish(
        self,
        record: Any,
        block: bool = False,
        timeout_s: float | None = None,
        with_ack: bool = False,
    ) -> Future[None] | None:
        fut: Future[None] | None = Future() if with_ack else None
        evt = InsertEvent(record=record, available_at=time.monotonic(), future=fut)
        if block:
            self._queue.put(evt, block=True, timeout=timeout_s)
        else:
            self._queue.put_nowait(evt)
        with self._metrics_lock:
            self._published += 1
        return fut

    def publish_many(
        self,
        records: list[Any],
        block: bool = False,
        timeout_s: float | None = None,
        with_ack: bool = False,
    ) -> list[Future[None]] | None:
        if not records:
            return [] if with_ack else None
        futures: list[Future[None]] | None = [] if with_ack else None
        for r in records:
            fut: Future[None] | None = Future() if with_ack else None
            evt = InsertEvent(record=r, available_at=time.monotonic(), future=fut)
            if block:
                self._queue.put(evt, block=True, timeout=timeout_s)
            else:
                self._queue.put_nowait(evt)
            if futures is not None and fut is not None:
                futures.append(fut)
        with self._metrics_lock:
            self._published += len(records)
        return futures

    def drain(self, timeout_s: float = 600.0) -> None:
        deadline = time.monotonic() + timeout_s
        with self._drain_cv:
            while self._inflight > 0 or not self._queue.empty():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError("InsertPubSub drain timed out")
                self._drain_cv.wait(timeout=min(0.05, remaining))

    def stats(self) -> dict[str, int | bool]:
        with self._metrics_lock:
            return {
                "running": self.is_running,
                "queue_size": self._queue.qsize(),
                "published": self._published,
                "written": self._written,
                "failed": self._failed,
                "retried": self._retried,
                "worker_threads": len(self._threads),
            }

    def _worker_loop(self) -> None:
        buckets: dict[str, list[InsertEvent]] = {}
        last_flush = time.monotonic()
        while True:
            now = time.monotonic()
            timeout = max(0.0, self._flush_interval_s - (now - last_flush))
            try:
                item = self._queue.get(timeout=timeout)
            except queue.Empty:
                item = None
            if item is _SENTINEL:
                self._flush_all(buckets)
                return
            if isinstance(item, InsertEvent):
                if item.available_at > now:
                    self._requeue(item)
                else:
                    table = item.record.TABLE
                    bucket = buckets.setdefault(table, [])
                    bucket.append(item)
                    with self._drain_cv:
                        self._inflight += 1
                    if len(bucket) >= self._batch_size:
                        self._flush_table(bucket)
                        buckets[table] = []
            if time.monotonic() - last_flush >= self._flush_interval_s:
                self._flush_all(buckets)
                last_flush = time.monotonic()

    def _flush_all(self, buckets: dict[str, list[InsertEvent]]) -> None:
        for table, events in list(buckets.items()):
            if events:
                self._flush_table(events)
                buckets[table] = []

    def _flush_table(self, events: list[InsertEvent]) -> None:
        records = [e.record for e in events]
        try:
            self._db_worker.insert_batch(records)
            for e in events:
                if e.future is not None and not e.future.done():
                    e.future.set_result(None)
            with self._drain_cv:
                self._inflight = max(0, self._inflight - len(events))
                self._drain_cv.notify_all()
            with self._metrics_lock:
                self._written += len(events)
        except Exception as exc:
            for e in events:
                if e.attempts < self._max_retries:
                    e.attempts += 1
                    e.available_at = time.monotonic() + self._retry_delay_s(e.attempts)
                    self._requeue(e, fail_exception=exc)
                    with self._metrics_lock:
                        self._retried += 1
                else:
                    if e.future is not None and not e.future.done():
                        e.future.set_exception(exc)
                    with self._drain_cv:
                        self._inflight = max(0, self._inflight - 1)
                        self._drain_cv.notify_all()
                    with self._metrics_lock:
                        self._failed += 1

    def _retry_delay_s(self, attempts: int) -> float:
        return (self._retry_backoff_ms / 1000.0) * (2 ** (attempts - 1))

    def _requeue(self, event: InsertEvent, fail_exception: Exception | None = None) -> None:
        try:
            self._queue.put_nowait(event)
        except queue.Full:
            if event.future is not None and not event.future.done():
                event.future.set_exception(fail_exception or queue.Full("Insert queue is full during retry"))
