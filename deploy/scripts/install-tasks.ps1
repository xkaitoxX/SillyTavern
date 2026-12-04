# One-time: registers Windows scheduled tasks for backups and health checks,
# and stops the PC sleeping on mains power so the site stays up 24/7.
# Run in an elevated PowerShell (Run as administrator).
$ErrorActionPreference = "Stop"
$scripts = $PSScriptRoot
$ps = "powershell.exe"
$common = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File"

$backup = New-ScheduledTaskAction -Execute $ps -Argument "$common `"$scripts\backup.ps1`""
Register-ScheduledTask -TaskName "SillyTavern Backup" -Action $backup `
    -Trigger (New-ScheduledTaskTrigger -Daily -At 4am) `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun) -Force | Out-Null

$health = New-ScheduledTaskAction -Execute $ps -Argument "$common `"$scripts\health-check.ps1`""
$trig = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName "SillyTavern Health" -Action $health -Trigger $trig `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable) -Force | Out-Null

# Never sleep / hibernate on AC power (display can still turn off)
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
Write-Host "Scheduled tasks installed; sleep on mains power disabled."
