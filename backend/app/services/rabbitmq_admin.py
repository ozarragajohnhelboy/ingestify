from __future__ import annotations

import base64
import json
from typing import Any
from urllib.parse import quote, unquote, urlparse
from urllib.request import Request, urlopen

from app.config import get_settings
from app.services.rabbitmq_client import ensure_topology, open_connection


def _vhost_path() -> str:
    settings = get_settings()
    parsed = urlparse(settings.rabbitmq_url)
    raw_vhost = unquote(parsed.path or "/")
    if not raw_vhost:
        raw_vhost = "/"
    return quote(raw_vhost, safe="")


def _mgmt_base_url() -> str:
    settings = get_settings()
    url = str(settings.rabbitmq_management_url or "").strip()
    if url:
        return url.rstrip("/")
    parsed = urlparse(settings.rabbitmq_url)
    scheme = "http"
    host = parsed.hostname or "localhost"
    return f"{scheme}://{host}:15672"


def _auth_header() -> str:
    settings = get_settings()
    token = f"{settings.rabbitmq_management_user}:{settings.rabbitmq_management_password}".encode("utf-8")
    return "Basic " + base64.b64encode(token).decode("ascii")


def _request_json(method: str, path: str, body: dict[str, Any] | None = None) -> Any:
    url = f"{_mgmt_base_url()}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = Request(url, data=data, method=method)
    req.add_header("Authorization", _auth_header())
    req.add_header("Content-Type", "application/json")
    with urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _safe_passive_counts(queue_name: str) -> dict[str, Any]:
    connection = open_connection(max_attempts=2)
    try:
        channel = connection.channel()
        ensure_topology(channel)
        method = channel.queue_declare(queue=queue_name, passive=True)
        return {
            "queue": queue_name,
            "message_count": int(getattr(method, "message_count", 0)),
            "consumer_count": int(getattr(method, "consumer_count", 0)),
            "state": "ok",
        }
    finally:
        connection.close()


def queue_health(queue_names: list[str]) -> dict[str, Any]:
    results: list[dict[str, Any]] = []
    errors: list[str] = []
    for queue_name in queue_names:
        try:
            path = f"/api/queues/{_vhost_path()}/{quote(queue_name, safe='')}"
            data = _request_json("GET", path)
            results.append(
                {
                    "queue": queue_name,
                    "message_count": int(data.get("messages", 0)),
                    "consumer_count": int(data.get("consumers", 0)),
                    "state": data.get("state", "unknown"),
                    "node": data.get("node"),
                }
            )
        except Exception:
            try:
                results.append(_safe_passive_counts(queue_name))
            except Exception as exc:
                errors.append(f"{queue_name}: {exc}")
                results.append({"queue": queue_name, "message_count": None, "consumer_count": None, "state": "down"})
    return {
        "broker": _mgmt_base_url(),
        "available": not errors,
        "errors": errors,
        "queues": results,
    }
