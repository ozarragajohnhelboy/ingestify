"""Resolve Apache GSSAPI/Kerberos identity (REMOTE_USER) to LDAP display name for created_by."""

from __future__ import annotations

import functools
import logging
import re
from typing import Any

from app.services.ad_client import lookup_ad_user
from app.text_chars import normalize_created_by

logger = logging.getLogger(__name__)

_DOMAIN_PREFIX_RE = re.compile(r"^[^\\]+\\(.+)$")


def normalize_sam_account_name(raw: str) -> str:
    """Strip DOMAIN\\user or user@domain down to sAMAccountName."""
    text = (raw or "").strip()
    if not text:
        return ""
    match = _DOMAIN_PREFIX_RE.match(text)
    if match:
        text = match.group(1).strip()
    if "@" in text:
        text = text.split("@", 1)[0].strip()
    return text


def remote_user_from_proxy_headers(
    *,
    x_remote_user: str | None = None,
    remote_user: str | None = None,
) -> str | None:
    """Identity from Apache mod_auth_gssapi (REMOTE_USER / X-Remote-User)."""
    for value in (x_remote_user, remote_user):
        text = (value or "").strip()
        if text:
            return text
    return None


def display_name_from_ad_record(record: dict | None) -> str | None:
    """LDAP display name for created_by (displayName, cn, or givenName + sn)."""
    if not record:
        return None

    for key in ("display_name", "displayName", "cn"):
        value = record.get(key)
        if value is not None:
            text = normalize_created_by(str(value))
            if text:
                return text

    given = str(record.get("givenName") or record.get("given_name") or "").strip()
    surname = str(record.get("sn") or record.get("surname") or "").strip()
    if given and surname:
        return normalize_created_by(f"{given} {surname}")
    if given:
        return normalize_created_by(given)

    return None


def resolve_request_created_by(request: Any) -> str | None:
    """
    Authenticated display name for DB created_by on plot/ingest requests.

    Prefers request.state.created_by (JWT name / LDAP displayName), then JWT
    profile fields. Never strips Unicode letters.
    """
    direct = normalize_created_by(getattr(request.state, "created_by", None))
    if direct:
        return direct

    user_info = getattr(request.state, "user_info", None) or {}
    if isinstance(user_info, dict):
        for key in ("name", "display_name", "created_by"):
            value = normalize_created_by(user_info.get(key))
            if value:
                return value

    return normalize_created_by(getattr(request.state, "sam_account_name", None))


@functools.lru_cache(maxsize=512)
def resolve_created_by_display_name(remote_user: str) -> str | None:
    """
    Map Apache REMOTE_USER to LDAP displayName for database created_by.
    Returns None when LDAP has no display name for the user.
    """
    text = (remote_user or "").strip()
    if not text:
        return None

    sam = normalize_sam_account_name(text)
    if not sam:
        return None

    try:
        ad_info = lookup_ad_user(sam)
    except Exception as exc:
        logger.warning("LDAP lookup failed for %r: %s", sam, exc)
        return None

    return display_name_from_ad_record(ad_info)
