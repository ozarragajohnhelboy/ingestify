# Start BT user-agent (if needed), then docker compose up.
# Use this instead of raw "docker compose up" on Windows.
#
#   .\scripts\docker-up.ps1
#   .\scripts\docker-up.ps1 -d --build

param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ComposeArgs
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot

& (Join-Path $PSScriptRoot "ensure-user-agent.ps1") -RepoRoot $repoRoot
if ($LASTEXITCODE -ne 0) {
    Write-Warning "[docker-up] user-agent did not start; continuing with docker compose (uploads may lack created_by)"
}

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
