"""Entry point for the Pub/Sub push worker (uvicorn REST API)."""
from __future__ import annotations

import logging
import sys

import uvicorn

from app.config import get_settings


def main() -> None:
    settings = get_settings()
    if not settings.gcs_pubsub_enabled:
        print("Set GCS_PUBSUB_ENABLED=true to start the Pub/Sub push worker", file=sys.stderr)
        sys.exit(1)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    port = int(settings.gcs_pubsub_push_port)
    uvicorn.run(
        "app.gcs_events.push_app:app",
        host="0.0.0.0",
        port=port,
        log_level="info",
    )


if __name__ == "__main__":
    main()
