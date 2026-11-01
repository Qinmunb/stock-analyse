#Requires -Version 5.1
<#
  Run this ON THE LAPTOP.
  Collects the project source + secrets + tunnel config + account DB into one zip
  that you copy to the ECS (C:\StockMonitor\stock-ecs-bundle.zip).

  Usage:
    powershell -ExecutionPolicy Bypass -File ops\ecs\00-make-bundle.ps1
    powershell -ExecutionPolicy Bypass -File ops\ecs\00-make-bundle.ps1 -Prebuilt
#>
param(
  [string]$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string]$OutZip = (Join-Path $env:USERPROFILE 'Desktop\stock-ecs-bundle.zip'),
  [switch]$Prebuilt,
  # UPDATE deploys must pass this: 20-deploy overwrites C:\StockMonitor\data with
  # payload\data, so shipping the laptop users.db would wipe the server's accounts
  # and watchlist. Only first-time deploys need the account DB in the bundle.
  # (ASCII only: PS 5.1 reads BOM-less .ps1 as ANSI, Chinese here breaks parsing.)
  [switch]$SkipUserDb
)

$ErrorActionPreference = 'Stop'
Write-Host "Project : $ProjectRoot"
Write-Host "Output  : $OutZip"

$busy = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  Write-Warning 'Backend is listening on :8000. Stop it first so users.db is consistent (WAL).'
}

if ($Prebuilt) {
  Write-Host 'Prebuilt mode: installing deps and building frontend on this machine...'
  Push-Location (Join-Path $ProjectRoot 'frontend')
  try {
    npm ci --registry=https://registry.npmmirror.com
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed: $LASTEXITCODE" }
    $env:NODE_OPTIONS = '--max-old-space-size=4096'
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed: $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

$stage = Join-Path $env:TEMP ('stock-bundle-' + [guid]::NewGuid().ToString('N'))
$app = Join-Path $stage 'app'
$payload = Join-Path $stage 'payload'
New-Item -ItemType Directory -Path $app, $payload -Force | Out-Null

$excludeDirs = @('.git', '__pycache__', '.idea', 'mobile', 'work', '.impeccable', '_backup_stockapp_20260913-235438', '.venv')
if (-not $Prebuilt) { $excludeDirs += @('node_modules', '.next') }

Write-Host 'Copying project...'
robocopy $ProjectRoot $app /E /NFL /NDL /NJH /NJS /XD $excludeDirs /XF *.log *.pyc tsconfig.tsbuildinfo | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with code $LASTEXITCODE" }

Write-Host 'Copying secrets...'
$backendEnv = Join-Path $ProjectRoot 'backend\.env'
$frontendEnv = Join-Path $ProjectRoot 'frontend\.env.local'
if (Test-Path $backendEnv) { Copy-Item $backendEnv (Join-Path $app 'backend\.env') -Force }
if (Test-Path $frontendEnv) { Copy-Item $frontendEnv (Join-Path $app 'frontend\.env.local') -Force }

Write-Host 'Copying account DB...'
$dataDir = Join-Path $payload 'data'
if ($SkipUserDb) {
  Write-Host 'SkipUserDb: update bundle carries no account DB; server users.db untouched'
} else {
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  $userDbDir = Join-Path $env:LOCALAPPDATA 'StockMonitor\data'
  if (Test-Path $userDbDir) {
    Get-ChildItem $userDbDir -Filter 'users.db*' | ForEach-Object {
      Copy-Item $_.FullName (Join-Path $dataDir $_.Name) -Force
    }
  } else {
    Write-Warning "No users.db found at $userDbDir"
  }
}

Write-Host 'Copying cloudflared + tunnel config...'
$binDir = Join-Path $payload 'bin'
$cfDir = Join-Path $payload 'cloudflared'
New-Item -ItemType Directory -Path $binDir, $cfDir -Force | Out-Null
$cfExe = Join-Path $env:LOCALAPPDATA 'AiRelayStation\cloudflared.exe'
if (Test-Path $cfExe) {
  Copy-Item $cfExe (Join-Path $binDir 'cloudflared.exe') -Force
} else {
  Write-Warning "cloudflared.exe not found at $cfExe - download it on the server instead."
}
$cfHome = Join-Path $env:USERPROFILE '.cloudflared'
if (Test-Path (Join-Path $cfHome 'config.yml')) {
  Copy-Item (Join-Path $cfHome 'config.yml') $cfDir -Force
}
Get-ChildItem $cfHome -Filter '*.json' -ErrorAction SilentlyContinue | ForEach-Object {
  Copy-Item $_.FullName $cfDir -Force
}

if (Test-Path $OutZip) { Remove-Item $OutZip -Force }
Write-Host 'Compressing...'
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $OutZip -CompressionLevel Optimal
Remove-Item $stage -Recurse -Force

$mb = [math]::Round((Get-Item $OutZip).Length / 1MB, 1)
Write-Host ''
Write-Host "Bundle ready: $OutZip ($mb MB)"
Write-Host 'Next: copy it to the ECS as C:\StockMonitor\stock-ecs-bundle.zip'
