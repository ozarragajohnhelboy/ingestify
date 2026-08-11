"""Apache reverse-proxy authentication: Kerberos/GSSAPI user via REMOTE_USER + LDAP display name."""

from __future__ import annotations

import asyncio
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.config import get_settings
from app.services.ad_identity import (
    normalize_sam_account_name,
    remote_user_from_proxy_headers,
    resolve_created_by_display_name,
)
from app.text_chars import normalize_created_by, safe_http_header_value

_AUTH_EXEMPT_PREFIXES = (
    "/health",
    "/api/health",
    "/api/ops/auth-status",
    "/docs",
    "/openapi.json",
    "/redoc",
)


class ProxyAuthMiddleware(BaseHTTPMiddleware):
    """
    Require identity from Apache (mod_auth_gssapi).
    Sets request.state.created_by to LDAP display name only.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        cid = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = cid

        path = request.url.path
        if not self._requires_proxy_user(path):
            request.state.remote_user = None
            request.state.sam_account_name = None
            request.state.created_by = None
            response = await call_next(request)
            response.headers["X-Request-ID"] = cid
            return response

        remote_user = remote_user_from_proxy_headers(
            x_remote_user=request.headers.get("x-remote-user"),
            remote_user=request.headers.get("remote-user"),
        )
        if not remote_user:
            local_user = (get_settings().windows_user or "").strip()
            if local_user:
                remote_user = local_user
        if not remote_user:
            return JSONResponse(
                status_code=401,
                content={
                    "detail": (
                        "Authentication required. Access BT Upload through Apache "
                        "with Kerberos/GSSAPI (REMOTE_USER header missing)."
                    ),
                },
                headers={"X-Request-ID": cid},
            )

        sam = normalize_sam_account_name(remote_user)
        created_by = normalize_created_by(await asyncio.to_thread(resolve_created_by_display_name, remote_user))

        request.state.remote_user = remote_user
        request.state.sam_account_name = sam or None
        request.state.created_by = created_by

        response = await call_next(request)
        response.headers["X-Request-ID"] = cid
        if created_by:
            header = safe_http_header_value(created_by)
            if header:
                response.headers["X-Created-By"] = header
        return response

    @staticmethod
    def _requires_proxy_user(path: str) -> bool:
        if not path.startswith("/api"):
            return False
        return not any(
            path == prefix or path.startswith(f"{prefix}/")
            for prefix in _AUTH_EXEMPT_PREFIXES
        )
