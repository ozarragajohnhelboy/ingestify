"""Shared helpers for TRJ NDJSON ingest streams."""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

logger = logging.getLogger(__name__)


async def watch_client_disconnect(
    request: Any,
    disconnected: dict[str, bool],
    *,
    confirmations: int = 2,
    interval_s: float = 0.25,
) -> None:
    """Set disconnected flag only after repeated disconnect signals (avoid false positives)."""
    streak = 0
    while not disconnected["flag"]:
        try:
            is_gone = await request.is_disconnected()
        except Exception:
            is_gone = False
        if is_gone:
            streak += 1
            if streak >= confirmations:
                disconnected["flag"] = True
                return
        else:
            streak = 0
        await asyncio.sleep(interval_s)


def _terminal_error_from_task(
    ingest_task: asyncio.Task,
    disconnected: dict[str, bool],
) -> dict[str, Any]:
    if disconnected["flag"] or ingest_task.cancelled():
        return {"status": 499, "detail": "TRJ ingest canceled by user."}
    try:
        exc = ingest_task.exception()
    except (asyncio.CancelledError, asyncio.InvalidStateError):
        return {"status": 499, "detail": "TRJ ingest canceled by user."}
    if exc is not None:
        return {"status": 500, "detail": f"TRJ ingest failed: {exc}"}
    return {"status": 500, "detail": "TRJ ingest ended without a result."}


async def iter_trj_ingest_ndjson(
    *,
    request: Any,
    disconnected: dict[str, bool],
    queue: asyncio.Queue[tuple[str, dict[str, Any]]],
    run_ingest: Callable[[], Awaitable[None]],
) -> AsyncIterator[str]:
    """
    Yield NDJSON progress/result/error events.

    Always emits a terminal result or error before closing, including when the
    client disconnects or the ingest task ends between queue polls.
    """
    disconnect_task = asyncio.create_task(watch_client_disconnect(request, disconnected))
    ingest_task = asyncio.create_task(run_ingest())
    terminal_sent = False

    try:
        while not terminal_sent:
            if disconnected["flag"] and not ingest_task.done():
                ingest_task.cancel()

            try:
                event_type, payload = await asyncio.wait_for(queue.get(), timeout=0.25)
            except asyncio.TimeoutError:
                if not ingest_task.done():
                    continue

                # Ingest finished — drain anything left on the queue (race fix).
                pending_events: list[tuple[str, dict[str, Any]]] = []
                while True:
                    try:
                        pending_events.append(queue.get_nowait())
                    except asyncio.QueueEmpty:
                        break

                for event_type, payload in pending_events:
                    line = json.dumps({"event": event_type, "data": payload}, default=str)
                    yield f"{line}\n"
                    if event_type in {"result", "error"}:
                        terminal_sent = True
                        break

                if not terminal_sent:
                    # Give a brief moment for run_ingest to enqueue its terminal event
                    # after the task flips to done (CancelledError path).
                    await asyncio.sleep(0)
                    late_events: list[tuple[str, dict[str, Any]]] = []
                    while True:
                        try:
                            late_events.append(queue.get_nowait())
                        except asyncio.QueueEmpty:
                            break
                    for event_type, payload in late_events:
                        line = json.dumps({"event": event_type, "data": payload}, default=str)
                        yield f"{line}\n"
                        if event_type in {"result", "error"}:
                            terminal_sent = True
                            break

                if not terminal_sent:
                    err = _terminal_error_from_task(ingest_task, disconnected)
                    line = json.dumps({"event": "error", "data": err}, default=str)
                    yield f"{line}\n"
                    terminal_sent = True
                break

            line = json.dumps({"event": event_type, "data": payload}, default=str)
            yield f"{line}\n"
            if event_type in {"result", "error"}:
                terminal_sent = True
                break
    finally:
        disconnected["flag"] = True
        disconnect_task.cancel()
        if not ingest_task.done():
            ingest_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await disconnect_task
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await ingest_task


async def put_ingest_failure(queue: asyncio.Queue, exc: BaseException) -> None:
    if isinstance(exc, (InterruptedError, asyncio.CancelledError)):
        await queue.put(("error", {"status": 499, "detail": "TRJ ingest canceled by user."}))
        return
    if isinstance(exc, FileNotFoundError):
        await queue.put(("error", {"status": 404, "detail": str(exc)}))
        return
    if isinstance(exc, ValueError):
        await queue.put(("error", {"status": 400, "detail": str(exc)}))
        return
    logger.exception("TRJ stream ingest failed")
    await queue.put(("error", {"status": 500, "detail": f"TRJ ingest failed: {exc}"}))
