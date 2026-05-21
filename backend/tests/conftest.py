"""Pytest defaults — set before app modules import Settings (no backend/.env in CI)."""

from __future__ import annotations

import os

os.environ.setdefault("GCS_BUCKET_NAME", "test-bucket")
os.environ.setdefault("GCS_ENV", "emulator")
os.environ.setdefault("GCS_EMULATOR_HOST", "127.0.0.1:4444")
