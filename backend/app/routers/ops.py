from __future__ import annotations

from ipaddress import ip_address

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy.engine import make_url

from app.config import get_settings
from app.services.rabbitmq_admin import queue_health

router = APIRouter(prefix="/api/ops", tags=["ops"])
settings = get_settings()


class QueueHealthResponse(BaseModel):
    broker: str
    available: bool
    errors: list[str]
    queues: list[dict]


class AppInfoResponse(BaseModel):
    database_configured: bool
    database_label: str
    database_ip_suffix: str | None = None
    database_host: str | None = None
    database_port: int | None = None
    database_name: str | None = None
    database_driver: str | None = None


def _is_local_host(host: str) -> bool:
    value = (host or "").strip().lower()
    if value in {"localhost", "host.docker.internal"}:
        return True
    try:
        parsed = ip_address(value)
    except ValueError:
        return False
    return parsed.is_loopback


def _database_label(*, host: str, database: str, username: str, secret_name: str) -> str:
    tokens = " ".join([host or "", database or "", username or "", secret_name or ""]).lower()
    if _is_local_host(host) or any(token in tokens for token in (" local", "localhost", " dev", "development")):
        return "Local"
    if any(token in tokens for token in ("uat", "staging", "stage", "test")):
        return "UAT"
    if any(token in tokens for token in ("prod", "production", "live")):
        return "Production"
    return "Configured"


def _ip_suffix(host: str) -> str | None:
    try:
        parsed = ip_address((host or "").strip())
    except ValueError:
        return None
    if parsed.version != 4:
        return None
    return str(int(str(parsed).rsplit(".", 1)[-1]))


@router.get("/queue-health", response_model=QueueHealthResponse)
def read_queue_health() -> QueueHealthResponse:
    queues = [
        settings.queue_transaction,
        settings.queue_db,
        settings.queue_status,
    ]
    payload = queue_health(queues)
    return QueueHealthResponse(**payload)


@router.get("/auth-status")
def auth_status() -> dict:
    """Public deploy check — which auth middleware is active (no secrets)."""
    method = (settings.auth_method or "proxy").strip().lower()
    return {
        "auth_method": method,
        "jwt_configured": bool((settings.jwt_secret or "").strip()),
        "ldap_configured": bool(
            (settings.ad_bind_user or "").strip() and (settings.ad_bind_password or "").strip()
        ),
    }


@router.get("/app-info", response_model=AppInfoResponse)
def read_app_info() -> AppInfoResponse:
    database_url = (settings.database_url or "").strip()
    if not database_url:
        return AppInfoResponse(
            database_configured=False,
            database_label="Not configured",
        )

    url = make_url(database_url)
    host = url.host or ""
    database = url.database or ""
    username = url.username or ""
    return AppInfoResponse(
        database_configured=True,
        database_label=_database_label(
            host=host,
            database=database,
            username=username,
            secret_name=settings.db_secret_name,
        ),
        database_ip_suffix=_ip_suffix(host),
        database_host=host or None,
        database_port=url.port,
        database_name=database or None,
        database_driver=url.drivername,
    )
