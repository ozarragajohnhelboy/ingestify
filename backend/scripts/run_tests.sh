#!/usr/bin/env bash
# Run backend unit tests with coverage gate (70%). Exit non-zero if tests or coverage fail.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Installing test dependencies (pytest, pytest-cov)..."
python -m pip install -q -r requirements.txt

if ! python -c "import pytest_cov" 2>/dev/null; then
  echo "ERROR: pytest-cov is not installed. Run: pip install -r requirements.txt"
  exit 1
fi

echo "Running pytest with coverage (70% minimum)..."
python -m pytest "$@"

echo ""
python scripts/coverage_report.py
