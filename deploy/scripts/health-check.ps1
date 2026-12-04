# Runs every 10 minutes (install-tasks.ps1). Logs status, restarts the container if unhealthy,
# and re-enables Tailscale Funnel if it dropped. Log: deploy/logs/health.log
param([string]$DeployDir = (Split-Path -Parent $PSScriptRoot), [int]$Port = 8000)
$logDir = Join-Path $DeployDir "logs"; New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "health.log"
function Log($m) { "$(Get-Date -Format s) $m" | Add-Content $log }

$state = (docker inspect -f "{{.State.Status}} {{.State.Health.Status}}" sillytavern 2>$null)
if (-not $state) {
    Log "DOWN container missing/docker not running - starting"
    Push-Location $DeployDir; docker compose up -d 2>&1 | Out-Null; Pop-Location
} elseif ($state -notmatch "running healthy" -and $state -notmatch "starting") {
    Log "UNHEALTHY ($state) - restarting"
    docker restart sillytavern | Out-Null
}

# 401 = up and correctly demanding a login. 200 would mean auth is OFF -> alarm.
try { $code = (Invoke-WebRequest "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 15).StatusCode }
catch { $code = [int]$_.Exception.Response.StatusCode }
if ($code -eq 401) { Log "OK local=401(auth enforced) $state" }
elseif ($code -eq 200) { Log "ALERT local=200 - SITE IS NOT ASKING FOR A PASSWORD" }
else { Log "WARN local=$code $state" }

$ts = "$env:ProgramFiles\Tailscale\tailscale.exe"
if (Test-Path $ts) {
    $funnel = & $ts funnel status 2>&1 | Out-String
    if ($funnel -notmatch "Funnel on") {
        Log "Funnel off - re-enabling"
        & $ts funnel --bg $Port 2>&1 | Out-Null
    }
}
# keep log small
if ((Get-Item $log).Length -gt 2MB) { Get-Content $log -Tail 2000 | Set-Content $log }
