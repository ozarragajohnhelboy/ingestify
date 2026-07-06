#!/usr/bin/env python3
"""Print unit-test coverage summary vs the 70% gate (reads coverage.json from pytest-cov)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

THRESHOLD = 70.0
BACKEND_ROOT = Path(__file__).resolve().parents[1]
COVERAGE_JSON_CANDIDATES = (
    BACKEND_ROOT / "coverage.json",
    BACKEND_ROOT / ".pytest_cache" / "coverage.json",
)


def _load_coverage_data() -> dict:
    for path in COVERAGE_JSON_CANDIDATES:
        if path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))

    data_file = BACKEND_ROOT / ".coverage"
    if data_file.is_file():
        import tempfile

        import coverage

        try:
            cov = coverage.Coverage(data_file=str(data_file))
            cov.load()
            with tempfile.NamedTemporaryFile(mode="w+", suffix=".json", delete=False) as tmp:
                tmp_path = Path(tmp.name)
            try:
                cov.json_report(outfile=str(tmp_path), ignore_errors=True)
                return json.loads(tmp_path.read_text(encoding="utf-8"))
            finally:
                tmp_path.unlink(missing_ok=True)
        except Exception as exc:
            raise FileNotFoundError(f"Could not read coverage data: {exc}") from exc

    raise FileNotFoundError(
        "No coverage data found. Run `python -m pytest` from backend/ first."
    )


def main() -> int:
    try:
        data = _load_coverage_data()
    except FileNotFoundError as exc:
        print(exc)
        return 1
    totals = data.get("totals", {})
    percent = float(totals.get("percent_covered", 0.0))
    covered = int(totals.get("covered_lines", 0))
    total = int(totals.get("num_statements", 0))
    missing = int(totals.get("missing_lines", 0))

    passed = percent >= THRESHOLD
    status = "PASS" if passed else "FAIL"
    bar_len = 30
    filled = int(bar_len * min(percent, 100.0) / 100.0)
    bar = "#" * filled + "-" * (bar_len - filled)

    print()
    print("=" * 60)
    print("  bt-upload-app backend — unit test coverage")
    print("=" * 60)
    print(f"  Threshold : {THRESHOLD:.0f}% (required)")
    print(f"  Actual    : {percent:.1f}%  [{status}]")
    print(f"  Lines     : {covered} / {total} covered ({missing} missing)")
    print(f"  Progress  : [{bar}] {percent:.1f}%")
    print("=" * 60)
    if passed:
        print("  Result: Meets the 70% coverage requirement.")
    else:
        gap = THRESHOLD - percent
        print(f"  Result: Below threshold by {gap:.1f} percentage points.")
        print("  Tip: see pytest terminal output for per-file missing lines.")
    print()

    meta = data.get("meta", {})
    include = meta.get("include", [])
    if include:
        print("  Scope (files in 70% gate — see backend/.coveragerc):")
        for line in include:
            print(f"    - {line}")
        print("  Out of gate: routers, workers, GCS/TRJ/plot integration modules.")
        print()

    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
