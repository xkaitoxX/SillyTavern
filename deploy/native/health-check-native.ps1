# Every 10 minutes: confirm the server answers AND still demands a password; restart if down; keep Funnel on.
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$Port = [int]((Select-String -Path "$root\config.yaml" -Pattern "^port:\s*(\d+)").Matches[0].Groups[1].Value)
$log = "$root\logs\health.log"
function Log($m) { "$(Get-Date -Format s) $m" | Add-Content $log }
try { $code = (Invoke-WebRequest "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 20).StatusCode }
catch { $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
switch ($code) {
    401 { Log "OK (auth enforced)" }
    200 { Log "ALERT: site answered WITHOUT asking for a password" }
    0   { Log "DOWN - restarting server task"; Stop-ScheduledTask "SillyTavern Server" -ErrorAction SilentlyContinue; Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq "node") { Stop-Process -Id $p.Id -Force } }; Start-ScheduledTask "SillyTavern Server" }
    default { Log "WARN http $code" }
}
$ts = "$env:ProgramFiles\Tailscale\tailscale.exe"
if (Test-Path $ts) {
    if ((& $ts funnel status 2>&1 | Out-String) -notmatch "Funnel on") { Log "Funnel off - re-enabling"; & $ts funnel --bg $Port 2>&1 | Out-Null }
}
foreach ($f in @($log, "$root\logs\server.log")) {
    if ((Test-Path $f) -and (Get-Item $f).Length -gt 5MB) { Get-Content $f -Tail 5000 | Set-Content $f }
}
