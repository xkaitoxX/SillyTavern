# Sets/resets a SillyTavern account password (native install). Typed at a hidden prompt; never saved anywhere.
#   powershell -ExecutionPolicy Bypass -File deploy\native\set-password-native.ps1 [-Account default-user]
param([string]$Account = "default-user")
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$p1 = Read-Host "New password for '$Account' (min 12 chars)" -AsSecureString
$p2 = Read-Host "Repeat password" -AsSecureString
$a = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p1))
$b = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p2))
if ($a -ne $b) { throw "Passwords do not match." }
if ($a.Length -lt 12) { throw "Use at least 12 characters - this login protects a public URL." }
Push-Location $root
node recover.js $Account $a | Out-Null
$ok = $LASTEXITCODE; Pop-Location; $a = $null; $b = $null
if ($ok -ne 0) { throw "Password change failed." }
Stop-ScheduledTask "SillyTavern Server" -ErrorAction SilentlyContinue; Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; Start-ScheduledTask "SillyTavern Server" -ErrorAction SilentlyContinue
Write-Host "Password set for '$Account'. Log in with username '$Account'."
