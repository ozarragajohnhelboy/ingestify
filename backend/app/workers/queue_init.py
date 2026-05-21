from __future__ import annotations

import logging
import os
import sys
import time

from app.services.rabbitmq_client import ensure_topology_online

logger = logging.getLogger(__name__)


def main() -> int:
    max_attempts = 10
    for attempt in range(1, max_attempts + 1):
        try:
            ensure_topology_online()
            logger.info("Queue topology initialization succeeded")
            return 0
        except Exception as exc:
            logger.warning("Queue topology initialization attempt %s/%s failed: %s", attempt, max_attempts, exc)
            if attempt < max_attempts:
                time.sleep(min(5, attempt))
    logger.error("Queue topology initialization failed after %s attempts", max_attempts)
    return 1


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    code = main()
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)
