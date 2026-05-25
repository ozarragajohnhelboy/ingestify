# Idempotent: ensure BT user-agent is installed and responding on 127.0.0.1:9876.
# Called automatically by scripts/docker-up.ps1 before docker compose up.
# Safe to run every time — skips install/start when already healthy.

param(
    [string]$RepoRoot = ""
)

$ErrorActionPreference = "Continue"

if (-not $RepoRoot) {
    $RepoRoot = Split-Path -Parent $PSScriptRoot
}

$sourcePs1   = Join-Path $RepoRoot "desktop\user-agent\bt-user-agent.ps1"
$installDir  = Join-Path $env:LOCALAPPDATA "bt-user-agent"
$installed   = Join-Path $installDir "bt-user-agent.ps1"
$marker      = Join-Path $installDir ".installed"
$startupDir  = [Environment]::GetFolderPath("Startup")
$shortcut    = Join-Path $startupDir "BT User Agent.lnk"
$healthUrl   = "http://127.0.0.1:9876/health"
$urlAclUrl    = "http://+:9876/"

function Ensure-HttpUrlAcl {
    # Required so Docker (host.docker.internal) can reach the agent on Windows.
    $user = "$env:USERDOMAIN\$env:USERNAME"
    $show = netsh http show urlacl 2>$null | Out-String
    if ($show -match [regex]::Escape($urlAclUrl)) {
        return $true
    }
    try {
        $null = netsh http add urlacl url=$urlAclUrl user=$user 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[user-agent] URL ACL added for $urlAclUrl ($user)"
            return $true
        }
    } catch {}
    Write-Warning @"
[user-agent] Could not register URL ACL for $urlAclUrl (needs Admin once on some PCs).
  Run PowerShell as Administrator, then:
    netsh http add urlacl url=$urlAclUrl user=$user
  Browser uploads still work on 127.0.0.1; Docker user-agent-init may fail until fixed.
"@
    return $false
}

function Test-AgentHealthy {
    try {
        $r = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Start-AgentProcess {
    if (-not (Test-Path $installed)) { return $false }
    $ps = (Get-Command powershell.exe -ErrorAction SilentlyContinue).Source
    if (-not $ps) { return $false }

    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*bt-user-agent.ps1*" } |
        ForEach-Object {
            try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
        }

    Start-Process -FilePath $ps `
        -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", "`"$installed`"") `
        -WindowStyle Hidden | Out-Null
    return $true
}

# Already running — nothing to do.
if (Test-AgentHealthy) {
    Write-Host "[user-agent] Already running on $healthUrl"
    exit 0
}

if (-not (Test-Path $sourcePs1)) {
    Write-Warning "[user-agent] Source not found: $sourcePs1 (skipping)"
    exit 0
}

# First-time install: copy script + startup shortcut (once).
$needsInstall = (-not (Test-Path $marker)) -or (-not (Test-Path $installed))
if ($needsInstall) {
    Write-Host "[user-agent] First-time install to $installDir"
    Ensure-HttpUrlAcl | Out-Null
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    Copy-Item -Path $sourcePs1 -Destination $installed -Force

    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($shortcut)
    $lnk.TargetPath = (Get-Command powershell.exe).Source
    $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$installed`""
    $lnk.WorkingDirectory = $installDir
    $lnk.WindowStyle = 7
    $lnk.Description = "BT Upload App user-identity helper"
    $lnk.Save()

    Get-Date -Format o | Set-Content -Path $marker -Encoding UTF8
    Write-Host "[user-agent] Startup shortcut: $shortcut"
} else {
    Write-Host "[user-agent] Already installed; starting agent only"
    Ensure-HttpUrlAcl | Out-Null
    Copy-Item -Path $sourcePs1 -Destination $installed -Force
}

if (Start-AgentProcess) {
    Start-Sleep -Milliseconds 800
    if (Test-AgentHealthy) {
        try {
            $who = Invoke-RestMethod -Uri "http://127.0.0.1:9876/whoami" -TimeoutSec 3
            Write-Host "[user-agent] Running as: $($who.username)"
        } catch {
            Write-Host "[user-agent] Started (whoami pending)"
        }
        exit 0
    }
}

Write-Warning "[user-agent] Could not start on $healthUrl - uploads will have empty created_by until fixed"
exit 0
