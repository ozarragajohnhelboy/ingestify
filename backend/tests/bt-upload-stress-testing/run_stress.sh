#!/usr/bin/env bash
# Run BT Upload stress tests from backend/
set -euo pipefail
cd "$(dirname "$0")/../.."
pip install -q -r tests/bt-upload-stress-testing/requirements-stress.txt
python tests/bt-upload-stress-testing/stress_runner.py "$@"
