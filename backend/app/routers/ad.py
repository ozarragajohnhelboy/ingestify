"""AD identity endpoint — returns current user's AD info."""
from __future__ import annotations

from fastapi import APIRouter

from app.config import get_settings
from app.services.ad_client import lookup_ad_user

router = APIRouter(prefix="/api/ad", tags=["ad"])


@router.get("/me")
def get_current_ad_user() -> dict:
    """Return AD info for the logged-in Windows user (WINDOWS_USER env var)."""
    settings = get_settings()
    username = (settings.windows_user or "").strip()

    if not username:
        return {"sam_account_name": None, "distinguished_name": None, "member_of": []}

    ad_info = lookup_ad_user(username)
    if ad_info:
        return ad_info

    # Fallback: return the raw username if LDAP is unreachable.
    return {"sam_account_name": username, "distinguished_name": None, "member_of": []}
