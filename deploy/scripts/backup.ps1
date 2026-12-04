# Daily backup of all SillyTavern data (characters, chats, memory, settings, API secrets).
# Keeps the newest $Keep archives. Scheduled by install-tasks.ps1.
# Restore: see deploy/README-DEPLOY.md, section "Restore".
param(
    [string]$DeployDir = (Split-Path -Parent $PSScriptRoot),
    [string]$BackupDir = "$env:USERPROFILE\SillyTavernBackups",
    [int]$Keep = 14
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$logDir = Join-Path $DeployDir "logs"; New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "backup.log"
$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$dest = Join-Path $BackupDir "sillytavern-$stamp.zip"
try {
    $items = @("data", "config", "config.yaml") | ForEach-Object { Join-Path $DeployDir $_ } | Where-Object { Test-Path $_ }
    Compress-Archive -Path $items -DestinationPath $dest -CompressionLevel Optimal -Force
    $size = [math]::Round((Get-Item $dest).Length / 1MB, 1)
    Get-ChildItem $BackupDir -Filter "sillytavern-*.zip" | Sort-Object LastWriteTime -Descending |
        Select-Object -Skip $Keep | Remove-Item -Force
    "$(Get-Date -Format s) OK $dest ($size MB)" | Add-Content $log
} catch {
    "$(Get-Date -Format s) FAILED $($_.Exception.Message)" | Add-Content $log
    exit 1
}
