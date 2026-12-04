# Runs SillyTavern natively (no Docker) on the Windows PC as a background scheduled task.
#  - Server task:  starts at sign-in, hidden, restarts automatically if it crashes, logs to logs\server.log
#  - Health task:  every 10 min, restarts server if it stops answering, checks auth + Funnel
#  - Backup task:  daily 04:00 (deploy\scripts\backup.ps1)
# Normal user:  starts at sign-in.   Run as administrator with -AtStartup:  starts at boot, before sign-in.
param([switch]$AtStartup)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$node = (Get-Command node).Source
New-Item -ItemType Directory -Force "$root\logs" | Out-Null
$hidden = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden"

$run = New-ScheduledTaskAction -Execute "powershell.exe" -WorkingDirectory $root `
    -Argument "$hidden -Command `"& '$node' server.js *>> '$root\logs\server.log'`""
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
if ($AtStartup) {
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
    Register-ScheduledTask -TaskName "SillyTavern Server" -Action $run -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
} else {
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    Register-ScheduledTask -TaskName "SillyTavern Server" -Action $run -Trigger $trigger -Settings $settings -Force | Out-Null
}

$health = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "$hidden -File `"$PSScriptRoot\health-check-native.ps1`""
$ht = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName "SillyTavern Health" -Action $health -Trigger $ht -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable) -Force | Out-Null

$bk = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "$hidden -File `"$root\deploy\scripts\backup.ps1`" -DeployDir `"$root`""
Register-ScheduledTask -TaskName "SillyTavern Backup" -Action $bk -Trigger (New-ScheduledTaskTrigger -Daily -At 4am) `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable) -Force | Out-Null

Start-ScheduledTask -TaskName "SillyTavern Server"
Write-Host "Installed. Server task started (trigger: $(if ($AtStartup) {'boot'} else {'sign-in'}))."
Write-Host "To stay up 24/7, stop the PC sleeping on mains power (admin):  powercfg /change standby-timeout-ac 0"
