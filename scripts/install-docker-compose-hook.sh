#!/usr/bin/env bash
# One-time setup: when you run "docker compose" inside bt-upload-app from WSL,
# automatically ensure the Windows user-agent is running first.
#
#   ./scripts/install-docker-compose-hook.sh
#
# Then you can keep using:  docker compose up -d --build

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARK="# bt-upload-app: auto user-agent before docker compose"
BLOCK=$(cat <<EOF

$MARK
_bt_upload_agent_ensure() {
  if command -v powershell.exe >/dev/null 2>&1; then
    local ps_script
    ps_script="\$(wslpath -w "$ROOT/scripts/ensure-user-agent.ps1" 2>/dev/null || echo "")"
    if [ -n "\$ps_script" ]; then
      powershell.exe -NoProfile -ExecutionPolicy Bypass -File "\$ps_script" -RepoRoot "\$(wslpath -w "$ROOT")" >/dev/null 2>&1 || true
    fi
  fi
}
docker() {
  if [[ "\$PWD" == *bt-upload-app* ]] && [[ "\${1:-}" == "compose" ]]; then
    _bt_upload_agent_ensure
  fi
  command docker "\$@"
}
EOF
)

BASHRC="${HOME}/.bashrc"
if [ -f "$BASHRC" ] && grep -qF "$MARK" "$BASHRC" 2>/dev/null; then
  echo "Hook already installed in $BASHRC"
  exit 0
fi

echo "$BLOCK" >> "$BASHRC"
echo "Installed hook in $BASHRC"
echo "Run:  source ~/.bashrc"
echo "Then: docker compose up -d --build   (same as before)"
