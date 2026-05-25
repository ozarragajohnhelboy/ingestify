# BT Upload App — local user-identity helper (pure PowerShell, no Python).
# Listens on http://127.0.0.1:9876/whoami and returns the current Windows account.

$ErrorActionPreference = "Stop"
$HostPort = "http://127.0.0.1:9876/"

function Get-UserInfo {
    $username = $env:USERNAME
    if ([string]::IsNullOrWhiteSpace($username)) {
        $username = [System.Environment]::UserName
    }
    return @{
        username    = $username.Trim()
        computer    = $env:COMPUTERNAME
        domain      = $env:USERDOMAIN
        user_domain = $env:USERDNSDOMAIN
        os          = "Windows"
        source      = "bt-user-agent"
    } | ConvertTo-Json -Compress
}

function Send-Response {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [int]$StatusCode,
        [string]$Body,
        [string]$ContentType = "application/json; charset=utf-8"
    )
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = $ContentType
    $Response.Headers.Add("Access-Control-Allow-Origin", "*")
    $Response.Headers.Add("Access-Control-Allow-Methods", "GET, OPTIONS")
    $Response.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
    $Response.Headers.Add("Cache-Control", "no-store")
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.Close()
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($HostPort)
$listener.Start()
Write-Host "[bt-user-agent] Listening on ${HostPort} as $env:USERDOMAIN\$env:USERNAME"

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response
        $path = $request.Url.AbsolutePath.TrimEnd("/")
        if ([string]::IsNullOrEmpty($path)) { $path = "/" }

        if ($request.HttpMethod -eq "OPTIONS") {
            Send-Response -Response $response -StatusCode 204 -Body "" -ContentType "text/plain"
            continue
        }

        if ($request.HttpMethod -ne "GET") {
            Send-Response -Response $response -StatusCode 405 -Body '{"error":"method_not_allowed"}'
            continue
        }

        switch ($path) {
            { $_ -in @("/", "/whoami") } {
                Send-Response -Response $response -StatusCode 200 -Body (Get-UserInfo)
            }
            "/health" {
                Send-Response -Response $response -StatusCode 200 -Body '{"ok":true}'
            }
            default {
                Send-Response -Response $response -StatusCode 404 -Body '{"error":"not_found"}'
            }
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
