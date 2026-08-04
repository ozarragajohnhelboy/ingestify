"""Run `cargo test` for backend/rust-ingest as part of the backend unit suite.

Skips when the Rust toolchain is unavailable (local machines without rustup).
CI / Docker images that build ingest-worker should have cargo and run these.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

_RUST_INGEST_DIR = Path(__file__).resolve().parents[2] / "rust-ingest"
_CARGO_TOML = _RUST_INGEST_DIR / "Cargo.toml"


def _cargo_bin() -> str | None:
    return shutil.which("cargo")


@pytest.mark.skipif(_cargo_bin() is None, reason="cargo not installed; skip Rust unit tests")
def test_rust_ingest_cargo_unit() -> None:
    assert _CARGO_TOML.is_file(), f"missing {_CARGO_TOML}"
    cargo = _cargo_bin()
    assert cargo is not None
    proc = subprocess.run(
        [cargo, "test", "--manifest-path", str(_CARGO_TOML), "--", "--nocapture"],
        cwd=str(_RUST_INGEST_DIR),
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        detail = (proc.stdout or "") + "\n" + (proc.stderr or "")
        pytest.fail(f"cargo test failed (exit {proc.returncode}):\n{detail}")
