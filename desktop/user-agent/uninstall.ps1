# Removes the BT Upload App user-identity helper.

$ErrorActionPreference = "SilentlyContinue"

$installDir = Join-Path $env:LOCALAPPDATA "bt-user-agent"
$startupDir = [Environment]::GetFolderPath("Startup")
$shortcut   = Join-Path $startupDir "BT User Agent.lnk"

# Stop any running instance.
Get-CimInstance Win32_Process |
    Where-Object { $_.CommandLine -like "*bt-user-agent.ps1*" -or $_.CommandLine -like "*bt-user-agent.py*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

if (Test-Path $shortcut)   { Remove-Item $shortcut   -Force }
if (Test-Path $installDir) { Remove-Item $installDir -Recurse -Force }

Write-Host "BT User Agent removed."
