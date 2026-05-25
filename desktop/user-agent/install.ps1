# Installs the BT Upload App user-identity helper (PowerShell — no Python required).
#
# Prefer running from the repo root via Docker instead:
#   .\scripts\docker-up.ps1        (Windows)
#   ./scripts/docker-up.sh         (WSL)
#
# Manual install only:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ensure = Join-Path $repoRoot "scripts\ensure-user-agent.ps1"

if (-not (Test-Path $ensure)) {
    Write-Error "Cannot find $ensure"
    exit 1
}

& $ensure -RepoRoot $repoRoot
exit $LASTEXITCODE
