"""Pytest hooks for optional live stress tests (excluded from default unit-test run)."""

from __future__ import annotations

import os

import pytest


def pytest_configure(config):
    config.addinivalue_line("markers", "stress: BT Upload live load test (needs running backend)")


def pytest_collection_modifyitems(config, items):
    if os.environ.get("STRESS_RUN_LIVE") != "1":
        skip = pytest.mark.skip(reason="Set STRESS_RUN_LIVE=1 and start backend to run live stress tests")
        for item in items:
            if "stress" in item.keywords:
                item.add_marker(skip)
