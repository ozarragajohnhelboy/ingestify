"""
Pure-Python NTLM SSO middleware — zero keytab, zero Kerberos, zero OS install.

How it works (3-step HTTP handshake):
  1. Browser sends request with no Authorization header
     → Server returns 401 WWW-Authenticate: NTLM
  2. Browser sends Type 1 (Negotiate) token
     → Server returns 401 + Type 2 (Challenge) token
  3. Browser sends Type 3 (Authenticate) token
     → Middleware parses the raw binary to extract Windows username
     → LDAP lookup → display name → request.state.created_by

No external pip dependencies for NTLM parsing (uses struct from stdlib).

SECURITY NOTE
─────────────
The username is extracted from the Type 3 message WITHOUT cryptographic
verification against the domain controller. Any client that can craft a
valid NTLM Type 3 message could claim any username. Acceptable for internal
intranet tools on a trusted LAN; not suitable as a sole security boundary
for sensitive data. Pair with AD_BIND_USER LDAP lookup to at least confirm
the username exists in the directory.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import logging
import struct
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.config import get_settings
from app.services.ad_identity import (
    normalize_sam_account_name,
    resolve_created_by_display_name,
)
from app.text_chars import normalize_created_by, safe_http_header_value

logger = logging.getLogger(__name__)

_NTLM_EXEMPT = ("/health", "/docs", "/openapi.json", "/redoc", "/static", "/favicon.ico")
_NTLMSSP_SIGNATURE = b"NTLMSSP\x00"
_SESSION_COOKIE = "bt_ntlm_session"
_SESSION_MAX_AGE = 86400  # 24h — avoids re-handshake on every API call


class PurePythonNtlmMiddleware(BaseHTTPMiddleware):
    """
    Seamless Windows SSO via NTLM HTTP handshake — no Kerberos, no keytab.

    Domain-joined PCs (including Profwiz-migrated) handle the handshake
    transparently; users never see a password prompt on intranet sites.

    Sets the same request.state fields as ProxyAuthMiddleware so the rest of
    the app (routers, workers, created_by) works without any other change:
      request.state.remote_user        — raw username from NTLM (e.g. "nds-26006")
      request.state.sam_account_name   — normalised sAMAccountName
      request.state.created_by         — LDAP displayName (or None if LDAP miss)
      request.state.correlation_id     — X-Request-ID
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        cid = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = cid

        path = request.url.path

        # Pass through health/docs/static without auth
        if self._is_exempt(path):
            request.state.remote_user = None
            request.state.sam_account_name = None
            request.state.created_by = None
            response = await call_next(request)
            response.headers["X-Request-ID"] = cid
            return response

        # Only enforce auth on /api/* paths
        if not path.startswith("/api"):
            response = await call_next(request)
            response.headers["X-Request-ID"] = cid
            return response

        session_user = _session_user_from_cookie(request.cookies.get(_SESSION_COOKIE))
        if session_user:
            return await self._authorize_user(request, call_next, session_user, cid)

        auth = request.headers.get("Authorization", "")

        # ── Step 1: No NTLM token → initiate handshake ───────────────────────
        if not auth.upper().startswith("NTLM "):
            return Response(
                status_code=401,
                headers={"WWW-Authenticate": "NTLM", "X-Request-ID": cid},
            )

        # ── Decode base64 token ───────────────────────────────────────────────
        try:
            token = base64.b64decode(auth.split(" ", 1)[1].strip())
        except Exception:
            return Response(
                status_code=401,
                headers={"WWW-Authenticate": "NTLM", "X-Request-ID": cid},
            )

        if not token.startswith(_NTLMSSP_SIGNATURE):
            return Response(
                status_code=401,
                headers={"WWW-Authenticate": "NTLM", "X-Request-ID": cid},
            )

        msg_type = struct.unpack_from("<I", token, 8)[0]

        # ── Step 2: Type 1 (Negotiate) → return Type 2 (Challenge) ───────────
        if msg_type == 1:
            challenge_b64 = base64.b64encode(_build_ntlm_type2()).decode()
            return Response(
                status_code=401,
                headers={
                    "WWW-Authenticate": f"NTLM {challenge_b64}",
                    "X-Request-ID": cid,
                },
            )

        # ── Step 3: Type 3 (Authenticate) → extract username ─────────────────
        if msg_type == 3:
            username = _extract_username(token)
            if username:
                logger.info("NTLM handshake complete for user=%r", username)
                return await self._authorize_user(
                    request, call_next, username, cid, set_session_cookie=True
                )

        # Unknown message type or empty username
        return Response(
            status_code=401,
            headers={"WWW-Authenticate": "NTLM", "X-Request-ID": cid},
        )

    async def _authorize_user(
        self,
        request: Request,
        call_next,
        username: str,
        cid: str,
        *,
        set_session_cookie: bool = False,
    ) -> Response:
        sam = normalize_sam_account_name(username)
        created_by = normalize_created_by(
            await asyncio.to_thread(resolve_created_by_display_name, username)
        )

        request.state.remote_user = username
        request.state.sam_account_name = sam or None
        request.state.created_by = created_by

        logger.info(
            "NTLM auth: user=%r sam=%r created_by=%r", username, sam, created_by
        )

        response = await call_next(request)
        response.headers["X-Request-ID"] = cid
        if created_by:
            header = safe_http_header_value(created_by)
            if header:
                response.headers["X-Created-By"] = header
        if set_session_cookie:
            response.set_cookie(
                key=_SESSION_COOKIE,
                value=_sign_session(username),
                max_age=_SESSION_MAX_AGE,
                httponly=True,
                samesite="lax",
                path="/",
            )
        return response

    @staticmethod
    def _is_exempt(path: str) -> bool:
        return any(
            path == p or path.startswith(p + "/")
            for p in _NTLM_EXEMPT
        )


# ── Session cookie helpers ─────────────────────────────────────────────────────

def _session_secret() -> str:
    settings = get_settings()
    explicit = (getattr(settings, "ntlm_session_secret", None) or "").strip()
    if explicit:
        return explicit
    bind_pw = (settings.ad_bind_password or "").strip()
    if bind_pw:
        return hashlib.sha256(f"bt-ntlm:{bind_pw}".encode()).hexdigest()
    return "ingestify-ntlm-dev-only"


def _sign_session(username: str) -> str:
    payload = base64.urlsafe_b64encode(username.encode("utf-8")).decode("ascii")
    sig = hmac.new(
        _session_secret().encode("utf-8"),
        payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    return f"{payload}.{sig}"


def _session_user_from_cookie(cookie_value: str | None) -> str | None:
    if not cookie_value or "." not in cookie_value:
        return None
    payload, sig = cookie_value.rsplit(".", 1)
    expected = hmac.new(
        _session_secret().encode("utf-8"),
        payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        username = base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8").strip()
    except Exception:
        return None
    return username or None


# ── NTLM binary helpers ────────────────────────────────────────────────────────

def _build_ntlm_type2() -> bytes:
    """
    Build a minimal NTLM Type 2 (Challenge) message.

    The server challenge is random per-call. Without a domain controller we
    cannot verify the client response — but we don't need to: we only need
    the browser to complete the handshake and send the Type 3 message that
    contains the plaintext username.

    Message layout:
      0-7   Signature     "NTLMSSP\\0"
      8-11  MessageType   2
      12-19 TargetName    SecurityBuffer (empty)
      20-23 NegotiateFlags
      24-31 ServerChallenge  (8 random bytes)
      32-39 Reserved
      40-47 TargetInfo    SecurityBuffer (empty)
    """
    # Flags: UNICODE | REQUEST_TARGET | NTLM | EXTENDED_SESSIONSECURITY
    flags = (
        0x00000001  # NTLMSSP_NEGOTIATE_UNICODE
        | 0x00000004  # NTLMSSP_REQUEST_TARGET
        | 0x00000200  # NTLMSSP_NEGOTIATE_NTLM
        | 0x00080000  # NTLMSSP_NEGOTIATE_EXTENDED_SESSIONSECURITY
    )
    server_challenge = uuid.uuid4().bytes[:8]  # 8 random bytes
    empty_buffer = struct.pack("<HHI", 0, 0, 56)  # Len=0 MaxLen=0 Offset=56

    return (
        _NTLMSSP_SIGNATURE
        + struct.pack("<I", 2)          # MessageType = 2
        + empty_buffer                  # TargetName SecurityBuffer
        + struct.pack("<I", flags)      # NegotiateFlags
        + server_challenge              # ServerChallenge (8 bytes)
        + b"\x00" * 8                   # Reserved
        + empty_buffer                  # TargetInfo SecurityBuffer
    )


def _extract_username(token: bytes) -> str | None:
    """
    Parse NTLM Type 3 (Authenticate) and return the UserName field.

    Type 3 SecurityBuffer layout — each SecurityBuffer is:
        Len     USHORT  (2 bytes)
        MaxLen  USHORT  (2 bytes)
        Offset  ULONG   (4 bytes)

    Field offsets from start of message:
        12  LmChallengeResponse
        20  NtChallengeResponse
        28  DomainName
        36  UserName            ← we want this
        44  Workstation
        52  EncryptedRandomSessionKey

    Username is encoded as UTF-16-LE.
    """
    try:
        user_len    = struct.unpack_from("<H", token, 36)[0]  # Len at offset 36
        user_offset = struct.unpack_from("<I", token, 40)[0]  # Offset at offset 40

        if user_len == 0 or user_offset + user_len > len(token):
            return None

        raw = token[user_offset: user_offset + user_len]
        username = raw.decode("utf-16-le").strip()
        return username or None

    except Exception as exc:
        logger.warning("NTLM Type 3 parse failed: %s", exc)
        return None
