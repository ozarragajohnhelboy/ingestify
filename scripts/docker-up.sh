#!/usr/bin/env bash
# Wrapper for docker compose from repo root.
#
#   ./scripts/docker-up.sh
#   ./scripts/docker-up.sh up -d --build

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
exec docker compose "$@"
