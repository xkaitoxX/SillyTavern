# Sets (or resets) a SillyTavern account password inside the running container.
# The password is typed at a hidden prompt and never written to disk or shell history.
# Usage:  powershell -ExecutionPolicy Bypass -File .\scripts\set-password.ps1 [-Account default-user]
param([string]$Account = "default-user")

$ErrorActionPreference = "Stop"
$p1 = Read-Host "New password for '$Account' (min 12 chars)" -AsSecureString
$p2 = Read-Host "Repeat password" -AsSecureString
$plain1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p1))
$plain2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p2))
if ($plain1 -ne $plain2) { Write-Error "Passwords do not match." }
if ($plain1.Length -lt 12) { Write-Error "Use at least 12 characters - this login protects a public URL." }

docker exec sillytavern node recover.js $Account $plain1 | Out-Null
$plain1 = $null; $plain2 = $null
if ($LASTEXITCODE -ne 0) { Write-Error "Password change failed. Is the container running? (docker ps)" }
Write-Host "Password set for '$Account'. Restarting so it takes effect..."
docker restart sillytavern | Out-Null
Write-Host "Done. Log in with username '$Account'."
