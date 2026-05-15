"""Shared SlowAPI limiter (per client IP, respects X-Forwarded-For)."""

from __future__ import annotations

from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request


def client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    if request.client:
        return request.client.host or get_remote_address(request)
    return get_remote_address(request)


limiter = Limiter(key_func=client_ip)
