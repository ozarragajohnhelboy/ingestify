"""Attach X-Request-ID to each request for tracing."""

from __future__ import annotations

import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response


class CorrelationIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        cid = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = cid
        # Track the Windows AD user forwarded from the frontend for upload attribution.
        request.state.created_by = request.headers.get("x-created-by") or None
        response = await call_next(request)
        response.headers["X-Request-ID"] = cid
        return response
