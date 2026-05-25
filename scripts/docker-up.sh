#!/usr/bin/env bash
# Start BT user-agent on Windows host (if needed), then docker compose up.
# Use from WSL instead of raw "docker compose up".
#
#   ./scripts/docker-up.sh
#   ./scripts/docker-up.sh up -d --build

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if command -v powershell.exe >/dev/null 2>&1; then
  WIN_SCRIPT="$(wslpath -w "$ROOT/scripts/ensure-user-agent.ps1")"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_SCRIPT" -RepoRoot "$(wslpath -w "$ROOT")" || true
else
  echo "[user-agent] powershell.exe not found - skip (run ensure-user-agent.ps1 on Windows host)"
fi

exec docker compose "$@"
