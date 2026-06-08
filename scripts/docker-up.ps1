# Wrapper for docker compose (same as running from repo root).
#
#   .\scripts\docker-up.ps1
#   .\scripts\docker-up.ps1 -d --build

param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ComposeArgs
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot

Push-Location $repoRoot
try {
    if ($ComposeArgs.Count -gt 0) {
        docker compose @ComposeArgs
    } else {
        docker compose up -d
    }
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
