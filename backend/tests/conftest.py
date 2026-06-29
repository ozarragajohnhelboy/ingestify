"""Pytest defaults — set before app modules import Settings (no backend/.env in CI)."""

from __future__ import annotations

import os

os.environ.setdefault("GCS_BUCKET_NAME", "test-bucket")
os.environ.setdefault("GCS_ENV", "emulator")
os.environ.setdefault("GCS_EMULATOR_HOST", "127.0.0.1:4444")

_METROCOUNT_TEST_PATH_MARKERS = (
    "processors/metrocount",
    "routers/metrocount",
    "services/metrocount",
)


def _is_metrocount_only_invocation(args: list[str]) -> bool:
    if not args:
        return False
    normalized = [str(arg).replace("\\", "/").lower() for arg in args if not str(arg).startswith("-")]
    if not normalized:
        return False
    return all(
        any(marker in path for marker in _METROCOUNT_TEST_PATH_MARKERS)
        for path in normalized
    )


def pytest_configure(config) -> None:
    """Scope coverage to mc_parse when only MetroCount tests are requested."""
    if not config.pluginmanager.hasplugin("cov"):
        return

    invocation = getattr(config, "invocation_params", None)
    user_args = list(invocation.args) if invocation else list(getattr(config, "args", []) or [])
    if not _is_metrocount_only_invocation(user_args):
        return
    if any(str(arg).startswith("--cov") for arg in user_args):
        return

    config.option.cov = ["app.metrocount.mc_parse"]
