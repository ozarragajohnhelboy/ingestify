"""Current user — works with all auth methods: JWT, NTLM, or Apache proxy."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.services.ad_client import lookup_ad_user
from app.services.ad_identity import resolve_request_created_by

router = APIRouter(prefix="/api/ad", tags=["ad"])


@router.get("/me")
def get_current_ad_user(request: Request) -> dict:
    """Return the AD profile of the authenticated user."""
    remote_user = getattr(request.state, "remote_user", None)
    if not remote_user:
        raise HTTPException(status_code=401, detail="Not authenticated.")

    sam        = getattr(request.state, "sam_account_name", None) or ""
    created_by = resolve_request_created_by(request)
    user_info  = getattr(request.state, "user_info", {}) or {}
    email      = user_info.get("email", "")

    # Try a fresh AD lookup (available on proxy/ntlm; JWT already has the data)
    ad_info = lookup_ad_user(sam) if sam else None
    if ad_info:
        return {
            **ad_info,
            "created_by": created_by,
            "remote_user": remote_user,
            "email": email or ad_info.get("email", ""),
        }

    return {
        "sam_account_name": sam or None,
        "distinguished_name": None,
        "member_of": [],
        "display_name": created_by,
        "created_by": created_by,
        "remote_user": remote_user,
        "email": email,
    }
