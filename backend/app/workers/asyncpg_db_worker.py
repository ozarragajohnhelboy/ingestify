from __future__ import annotations

import asyncio
import dataclasses
import json
import threading
from datetime import date, datetime
from decimal import Decimal
from typing import Any

import asyncpg

from app.db import json_dumps_db

_JSONB_COLUMNS: dict[str, frozenset[str]] = {
    "dim_job_trans": frozenset({"payload"}),
    "dim_loc": frozenset({"payload"}),
    "dim_vehicle_type": frozenset({"legacy_codes"}),
}

_TEXT_JSON_COLUMNS: dict[str, frozenset[str]] = {
    "tbl_job_trans": frozenset({"payload"}),
}

_META_FIELDS = frozenset({"TABLE", "SCHEMA"})


def _db_fields(record: Any) -> list[dataclasses.Field[Any]]:
    fields = [f for f in dataclasses.fields(record) if f.name not in _META_FIELDS]
    explicit_cols = getattr(type(record), "DB_COLUMNS", None)
    if not explicit_cols:
        return fields
    by_name = {f.name: f for f in fields}
    missing = [c for c in explicit_cols if c not in by_name]
    if missing:
        raise ValueError(f"Model {type(record).__name__} DB_COLUMNS has unknown field(s): {', '.join(missing)}")
    return [by_name[c] for c in explicit_cols]


def _coerce(value: Any, col: str, table: str) -> Any:
    if value is None:
        return None
    if col in _JSONB_COLUMNS.get(table, frozenset()) and isinstance(value, (dict, list)):
        return json_dumps_db(value)
    if col in _TEXT_JSON_COLUMNS.get(table, frozenset()) and isinstance(value, (dict, list)):
        return json_dumps_db(value)
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value
    return value


class AsyncpgDatabaseWorker:
    """Thread-safe DB worker using asyncpg COPY (ingestify_v2 parity)."""

    def __init__(
        self,
        dsn: str,
        schema: str = "public",
        min_conn: int = 8,
        max_conn: int = 64,
        batch_page_size: int = 5000,
        statement_timeout_ms: int = 15000,
        lock_timeout_ms: int = 2000,
        synchronous_commit: str = "off",
    ) -> None:
        self._dsn = dsn
        self._schema = (schema or "").strip() or "public"
        self._min_conn = min_conn
        self._max_conn = max_conn
        self._batch_page_size = batch_page_size
        self._statement_timeout_ms = statement_timeout_ms
        self._lock_timeout_ms = lock_timeout_ms
        self._synchronous_commit = synchronous_commit
        self._command_timeout_s = max(10, int(statement_timeout_ms / 1000) + 5)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._pool: asyncpg.Pool | None = None
        self._ready = threading.Event()
        self._start_lock = threading.Lock()
        self._closed = False
        self._init_error: str | None = None

    def start(self) -> None:
        with self._start_lock:
            if self._closed:
                raise RuntimeError("AsyncpgDatabaseWorker is closed")
            if self._thread is not None and self._thread.is_alive() and self._pool is not None:
                return
            if self._thread is not None and self._thread.is_alive() and self._pool is None:
                detail = self._init_error or "unknown connection error"
                raise RuntimeError(f"Failed to initialize asyncpg pool: {detail}")
            self._ready.clear()
            self._init_error = None
            self._thread = threading.Thread(target=self._run_loop, name="asyncpg-db-worker", daemon=True)
            self._thread.start()
            self._ready.wait(timeout=30)
            if self._loop is None or self._pool is None:
                detail = self._init_error or "timed out waiting for pool startup"
                raise RuntimeError(f"Failed to initialize asyncpg pool: {detail}")

    def close(self) -> None:
        with self._start_lock:
            if self._closed:
                return
            self._closed = True
            loop = self._loop
            thread = self._thread
            if loop is None or thread is None:
                return
            if self._pool is not None:
                fut = asyncio.run_coroutine_threadsafe(self._close_pool(), loop)
                fut.result(timeout=20)
            loop.call_soon_threadsafe(loop.stop)
            thread.join(timeout=20)
            self._thread = None
            self._loop = None
            self._pool = None

    def _run_loop(self) -> None:
        loop = asyncio.new_event_loop()
        self._loop = loop
        asyncio.set_event_loop(loop)
        try:
            loop.run_until_complete(self._init_pool())
        except Exception as exc:
            self._init_error = str(exc) or exc.__class__.__name__
            self._pool = None
        finally:
            self._ready.set()
        if self._pool is None:
            loop.close()
            self._loop = None
            return
        loop.run_forever()
        pending = asyncio.all_tasks(loop=loop)
        for task in pending:
            task.cancel()
        if pending:
            loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
        loop.close()

    async def _init_pool(self) -> None:
        self._pool = await asyncpg.create_pool(
            dsn=self._dsn,
            min_size=self._min_conn,
            max_size=self._max_conn,
            command_timeout=self._command_timeout_s,
            server_settings={
                "application_name": "ingestify_worker",
                "statement_timeout": str(self._statement_timeout_ms),
                "lock_timeout": str(self._lock_timeout_ms),
                "synchronous_commit": self._synchronous_commit,
                "search_path": self._schema,
            },
        )

    async def _close_pool(self) -> None:
        if self._pool is not None:
            await self._pool.close()

    def _run_async(self, coro: Any) -> Any:
        self.start()
        if self._loop is None:
            raise RuntimeError("AsyncpgDatabaseWorker event loop is not running")
        fut = asyncio.run_coroutine_threadsafe(coro, self._loop)
        return fut.result()

    async def _insert_batch_async(self, records: list[Any]) -> None:
        if not records:
            return
        if self._pool is None:
            raise RuntimeError("AsyncpgDatabaseWorker pool is not initialized")
        first = records[0]
        table = first.TABLE
        schema = self._schema or first.SCHEMA
        all_field_names = [f.name for f in _db_fields(first)]
        active_cols = [col for col in all_field_names if any(getattr(r, col) is not None for r in records)]
        if not active_cols:
            raise ValueError(f"Batch for {schema}.{table} has no fields to insert.")
        rows = [tuple(_coerce(getattr(r, col), col, table) for col in active_cols) for r in records]
        async with self._pool.acquire() as conn:
            async with conn.transaction():
                for offset in range(0, len(rows), self._batch_page_size):
                    chunk = rows[offset : offset + self._batch_page_size]
                    await conn.copy_records_to_table(
                        table_name=table,
                        schema_name=schema,
                        records=chunk,
                        columns=active_cols,
                    )

    def insert_batch(self, records: list[Any]) -> None:
        self._run_async(self._insert_batch_async(records))
