from __future__ import annotations

import hashlib

from app.services.deliverable_store import _file_sha256_hex


def test_file_sha256_hex() -> None:
    payload = b"test-content"
    assert _file_sha256_hex(payload) == hashlib.sha256(payload).hexdigest().lower()
