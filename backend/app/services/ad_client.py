"""Windows Active Directory lookup via LDAP (ldap3)."""
from __future__ import annotations

import logging

from ldap3 import ALL, ANONYMOUS, SIMPLE, SUBTREE, Connection, Server
from ldap3.utils.conv import escape_filter_chars

from app.config import get_settings

logger = logging.getLogger(__name__)


def lookup_ad_user(username: str) -> dict | None:
    """
    Query AD for a given sAMAccountName.
    Returns dict with sam_account_name, distinguished_name, member_of, or None on failure.
    """
    if not username:
        return None

    settings = get_settings()
    try:
        server = Server(settings.ad_dc, port=389, get_info=ALL, connect_timeout=5)
        bind_user = settings.ad_bind_user or None
        bind_pw = settings.ad_bind_password or None

        # Use SIMPLE bind if service account credentials are configured, else ANONYMOUS.
        auth = SIMPLE if (bind_user and bind_pw) else ANONYMOUS
        conn = Connection(server, user=bind_user, password=bind_pw, authentication=auth, auto_bind=True)

        safe_username = escape_filter_chars(username)
        conn.search(
            settings.ad_base_dn,
            f"(sAMAccountName={safe_username})",
            SUBTREE,
            attributes=[
                "sAMAccountName",
                "distinguishedName",
                "memberOf",
                "displayName",
                "cn",
                "givenName",
                "sn",
            ],
        )

        if not conn.entries:
            logger.info("AD: no entry found for %r", username)
            return None

        entry = conn.entries[0]

        def _attr(name: str) -> str | None:
            if not hasattr(entry, name):
                return None
            value = getattr(entry, name)
            if value is None:
                return None
            text = str(value).strip()
            return text or None

        sam = _attr("sAMAccountName") or username
        record = {
            "sam_account_name": sam,
            "distinguished_name": _attr("distinguishedName"),
            "member_of": list(entry.memberOf) if entry.memberOf else [],
            "displayName": _attr("displayName"),
            "cn": _attr("cn"),
            "givenName": _attr("givenName"),
            "sn": _attr("sn"),
        }
        from app.services.ad_identity import display_name_from_ad_record

        record["display_name"] = display_name_from_ad_record(record)
        return record
    except Exception as exc:
        logger.warning("AD lookup failed for %r: %s", username, exc)
        return None
