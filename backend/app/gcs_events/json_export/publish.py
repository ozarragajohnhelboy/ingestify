"""Publish external JSON export rows to InsertPubSub."""
from __future__ import annotations

import hashlib
from typing import Any

from app.trj.ingestify.copy_models import DimJobTransCopy, TblJobTransCopy, TblTransObject
from app.trj.ingestify.trj_publish import _wait_for_ack


def publish_json_export_batch(
    pubsub: Any,
    *,
    header: DimJobTransCopy,
    parents: list[TblJobTransCopy],
    children: list[TblTransObject],
    wait_for_ack: bool = True,
) -> dict[str, int]:
    header_future = pubsub.publish(header, block=False, with_ack=wait_for_ack)
    if wait_for_ack:
        _wait_for_ack(header_future, ignore_unique_violation=True)

    parent_futures = pubsub.publish_many(parents, block=False, with_ack=wait_for_ack)
    if wait_for_ack:
        _wait_for_ack(parent_futures)

    child_futures = pubsub.publish_many(children, block=False, with_ack=wait_for_ack)
    if wait_for_ack:
        _wait_for_ack(child_futures)

    return {
        "header_rows": 1,
        "job_rows": len(parents),
        "object_rows": len(children),
    }


def publish_json_export_rows(
    pubsub: Any,
    *,
    parents: list[TblJobTransCopy],
    children: list[TblTransObject],
    wait_for_ack: bool = True,
) -> dict[str, int]:
    """Publish fact rows only (used for chunk 1+ when header already exists)."""
    parent_futures = pubsub.publish_many(parents, block=False, with_ack=wait_for_ack)
    if wait_for_ack:
        _wait_for_ack(parent_futures)

    child_futures = pubsub.publish_many(children, block=False, with_ack=wait_for_ack)
    if wait_for_ack:
        _wait_for_ack(child_futures)

    return {
        "header_rows": 0,
        "job_rows": len(parents),
        "object_rows": len(children),
    }


def content_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
