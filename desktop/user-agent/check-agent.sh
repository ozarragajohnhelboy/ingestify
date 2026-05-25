#!/bin/sh
# One-shot check: Windows user-agent must be reachable from Docker (host.docker.internal).
set -eu

AGENT_URL="${BT_AGENT_URL:-http://host.docker.internal:9876/health}"
TRIES="${BT_AGENT_TRIES:-8}"

i=1
while [ "$i" -le "$TRIES" ]; do
  if curl -sf "$AGENT_URL" >/dev/null 2>&1; then
    echo "[user-agent-init] OK ($AGENT_URL)"
    exit 0
  fi
  echo "[user-agent-init] waiting for agent ($i/$TRIES)..."
  sleep 1
  i=$((i + 1))
done

echo ""
echo "[user-agent-init] ERROR: BT user-agent is not running on Windows (port 9876)."
echo ""
echo "  The agent runs on your PC, not inside Docker. Start it once:"
echo ""
echo "    ./scripts/docker-up.sh up -d --build"
echo ""
echo "  Or install a one-time WSL hook so plain 'docker compose up' always works:"
echo ""
echo "    ./scripts/install-docker-compose-hook.sh"
echo "    source ~/.bashrc"
echo ""
exit 1
