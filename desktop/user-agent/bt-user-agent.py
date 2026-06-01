"""BT Upload App — local user-identity helper.

Runs in the background on each user's PC and exposes the current Windows
account name on http://127.0.0.1:9876/whoami so the bt-upload-app frontend
can attach it as the X-Created-By header without requiring a login.

No third-party dependencies — runs on any stock Python 3.9+ install.
"""
from __future__ import annotations

import getpass
import json
import logging
import os
import platform
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 9876

logger = logging.getLogger("bt-user-agent")


def get_user_info() -> dict:
    """Collect identity attributes available without elevated permissions."""
    try:
        username = os.getlogin()
    except OSError:
        username = getpass.getuser()

    return {
        "username": (username or "").strip(),
        "computer": platform.node() or socket.gethostname(),
        "domain": os.environ.get("USERDOMAIN", ""),
        "user_domain": os.environ.get("USERDNSDOMAIN", ""),
        "os": f"{platform.system()} {platform.release()}".strip(),
        "source": "bt-user-agent",
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "bt-user-agent/1.0"

    def _write(self, status: int, body: bytes, content_type: str = "application/json") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        # Loopback service consumed by browsers from various origins (localhost,
        # company URLs). Permissive CORS is acceptable since the data exposed
        # here is already known to the local user.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._write(204, b"", "text/plain")

    def do_GET(self) -> None:
        path = (self.path or "/").split("?", 1)[0]

        if path in ("/", "/whoami"):
            payload = json.dumps(get_user_info()).encode("utf-8")
            self._write(200, payload)
        elif path == "/health":
            self._write(200, b'{"ok": true}')
        else:
            self._write(404, b'{"error": "not_found"}')

    def log_message(self, fmt: str, *args) -> None:
        logger.info("%s %s", self.address_string(), fmt % args)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [bt-user-agent] %(message)s")

    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError as exc:
        logger.error("Cannot bind %s:%d (%s). Already running?", HOST, PORT, exc)
        return 1

    info = get_user_info()
    logger.info("Listening on http://%s:%d as %s@%s", HOST, PORT, info["username"], info["computer"])

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("Shutting down")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
