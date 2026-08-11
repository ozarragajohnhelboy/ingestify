"""
JWT authentication middleware — verifies tokens issued by the Express auth-server.

Flow:
  React  →  GET /api/auth/ntlm  →  auth-server returns JWT
  React stores JWT  →  attaches  Authorization: Bearer <token>  to all /api/* calls
  FastAPI (this middleware) decodes the JWT → request.state.created_by / remote_user

Sets the same request.state fields as the old NTLM/proxy middlewares so all
existing routers (upload, ad, jobs…) work without change:
  request.state.remote_user        — Windows sAMAccountName
  request.state.sam_account_name   — same as remote_user (already normalised by auth-server)
  request.state.created_by         — AD displayName (= JWT "name" claim)
  request.state.correlation_id     — X-Request-ID
"""

from __future__ import annotations

import logging
import uuid

import jwt as pyjwt
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.config import get_settings
from app.text_chars import normalize_created_by, safe_http_header_value

logger = logging.getLogger(__name__)

_EXEMPT_PREFIXES = (
    "/health",
    "/api/health",
    "/api/ops/auth-status",
    "/docs",
    "/openapi.json",
    "/redoc",
    "/static",
    "/favicon.ico",
)


class JwtAuthMiddleware(BaseHTTPMiddleware):
    """
    Verify Bearer JWT on every /api/* request.
    Passes /health, /docs and static paths without auth.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        cid = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = cid

        path = request.url.path

        # ── Exempt paths ──────────────────────────────────────────────────────
        if self._is_exempt(path) or not path.startswith("/api"):
            request.state.remote_user       = None
            request.state.sam_account_name  = None
            request.state.created_by        = None
            response = await call_next(request)
            response.headers["X-Request-ID"] = cid
            return response

        # ── Extract Bearer token ──────────────────────────────────────────────
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return JSONResponse(
                status_code=401,
                content={"detail": "Missing or invalid Authorization header. Expected: Bearer <token>"},
                headers={"X-Request-ID": cid},
            )

        token = auth_header[len("Bearer "):]
        settings = get_settings()
        jwt_secret = (settings.jwt_secret or "").strip()
        if not jwt_secret:
            logger.error("JWT_SECRET is not configured — cannot verify tokens.")
            return JSONResponse(
                status_code=500,
                content={"detail": "Server auth misconfiguration."},
                headers={"X-Request-ID": cid},
            )

        # ── Verify & decode ───────────────────────────────────────────────────
        try:
            payload = pyjwt.decode(token, jwt_secret, algorithms=["HS256"])
        except pyjwt.ExpiredSignatureError:
            return JSONResponse(
                status_code=401,
                content={"detail": "Token expired. Please log in again."},
                headers={"X-Request-ID": cid},
            )
        except pyjwt.InvalidTokenError as exc:
            return JSONResponse(
                status_code=401,
                content={"detail": f"Invalid token: {exc}"},
                headers={"X-Request-ID": cid},
            )

        username   = normalize_created_by(payload.get("username")) or ""
        name       = normalize_created_by(payload.get("name")) or username
        email      = normalize_created_by(payload.get("email")) or ""

        request.state.remote_user       = username
        request.state.sam_account_name  = username
        request.state.created_by        = name          # displayName → created_by in DB
        request.state.user_info         = {             # full profile for routes that want it
            "username": username,
            "name":     name,
            "email":    email,
        }

        logger.info("JWT auth: user=%r name=%r", username, name)

        response = await call_next(request)
        response.headers["X-Request-ID"] = cid
        if name:
            header = safe_http_header_value(name)
            if header:
                response.headers["X-Created-By"] = header
        return response

    @staticmethod
    def _is_exempt(path: str) -> bool:
        return any(path == p or path.startswith(p + "/") for p in _EXEMPT_PREFIXES)
