"""Shared SlowAPI limiter (per client IP, respects X-Forwarded-For)."""

from __future__ import annotations

from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from app.config import get_settings


def client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    if request.client:
        return request.client.host or get_remote_address(request)
    return get_remote_address(request)


class _LimiterProxy:
    """Wraps SlowAPI limiter; no-ops @limiter.limit when rate_limit_disabled=True (stress tests)."""

    def __init__(self, inner: Limiter, *, disabled: bool) -> None:
        self._inner = inner
        self._disabled = disabled

    def limit(self, limit_value: str):
        if self._disabled:
            def _decorator(func):
                return func

            return _decorator
        return self._inner.limit(limit_value)

    def __getattr__(self, name: str):
        return getattr(self._inner, name)


settings = get_settings()
limiter = _LimiterProxy(Limiter(key_func=client_ip), disabled=settings.rate_limit_disabled)
