"""Current user from Apache GSSAPI identity + LDAP (same as created_by resolution)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.services.ad_client import lookup_ad_user

router = APIRouter(prefix="/api/ad", tags=["ad"])


@router.get("/me")
def get_current_ad_user(request: Request) -> dict:
    """Return AD profile for the user authenticated by Apache (REMOTE_USER + LDAP)."""
    remote_user = getattr(request.state, "remote_user", None)
    if not remote_user:
        raise HTTPException(
            status_code=401,
            detail="Not authenticated. Use Apache reverse proxy with Kerberos/GSSAPI.",
        )

    sam = getattr(request.state, "sam_account_name", None) or ""
    created_by = getattr(request.state, "created_by", None)

    ad_info = lookup_ad_user(sam) if sam else None
    if ad_info:
        return {
            **ad_info,
            "created_by": created_by,
            "remote_user": remote_user,
        }

    return {
        "sam_account_name": sam or None,
        "distinguished_name": None,
        "member_of": [],
        "display_name": created_by,
        "created_by": created_by,
        "remote_user": remote_user,
    }
