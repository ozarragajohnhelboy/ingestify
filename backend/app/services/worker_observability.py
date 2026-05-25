from __future__ import annotations

from typing import Any


def _error_code_for_exception(exc: Exception) -> str:
    name = exc.__class__.__name__.lower()
    if isinstance(exc, FileNotFoundError):
        return "VALIDATION_ERROR"
    if "validation" in name:
        return "VALIDATION_ERROR"
    if "timeout" in name:
        return "TIMEOUT"
    if "connection" in name or "socket" in name:
        return "QUEUE_CONNECTION_ERROR"
    if isinstance(exc, ValueError):
        return "VALIDATION_ERROR"
    return "UNEXPECTED_ERROR"


def build_failure_metadata(*, stage: str, exc: Exception, retry_count: int) -> dict[str, Any]:
    return {
        "retry_reason": stage,
        "error_code": _error_code_for_exception(exc),
        "error_stage": stage,
        "retry_count": retry_count,
        "last_error": str(exc),
    }


def merge_failure_payload(payload: dict[str, Any], *, stage: str, exc: Exception, retry_count: int) -> dict[str, Any]:
    return {**payload, **build_failure_metadata(stage=stage, exc=exc, retry_count=retry_count)}
