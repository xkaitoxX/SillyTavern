# Preserves an independent copy of the ORIGINAL base model(s) before any optimisation/fine-tune.
# `ollama cp` alone is not a real backup (copies share the same blob files), so this exports
# the manifest + every referenced blob into a standalone folder that can be restored offline.
#
#   powershell -ExecutionPolicy Bypass -File backup-models.ps1 -Models qwen3.5:4b,qwen3.5:9b
# Restore: copy the folder's "blobs" and "manifests" contents back into %USERPROFILE%\.ollama\models\
param(
    [string[]]$Models = @("qwen3.5:4b"),
    [string]$Dest = "$env:USERPROFILE\OllamaModelBackups"
)
$ErrorActionPreference = "Stop"
$root = "$env:USERPROFILE\.ollama\models"
foreach ($m in $Models) {
    $name, $tag = $m.Split(":"); if (-not $tag) { $tag = "latest" }
    $man = Join-Path $root "manifests\registry.ollama.ai\library\$name\$tag"
    if (-not (Test-Path $man)) { Write-Warning "$m not found locally"; continue }
    $target = Join-Path $Dest "$name-$tag-original"
    $manDest = Join-Path $target "manifests\registry.ollama.ai\library\$name"
    New-Item -ItemType Directory -Force $manDest, (Join-Path $target "blobs") | Out-Null
    Copy-Item $man (Join-Path $manDest $tag) -Force
    $j = Get-Content $man -Raw | ConvertFrom-Json
    $digests = @($j.config.digest) + @($j.layers | ForEach-Object { $_.digest })
    foreach ($d in $digests) {
        $blob = Join-Path $root ("blobs\" + $d.Replace(":", "-"))
        $out = Join-Path $target ("blobs\" + $d.Replace(":", "-"))
        if (-not (Test-Path $out)) { Copy-Item $blob $out }
        $h = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
        if ("sha256:$h" -ne $d) { throw "Checksum mismatch for $d" }
    }
    $gb = [math]::Round(((Get-ChildItem $target -Recurse -File | Measure-Object Length -Sum).Sum / 1GB), 2)
    Write-Host "Backed up $m -> $target ($gb GB, checksums verified)"
}
