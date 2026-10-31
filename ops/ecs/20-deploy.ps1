#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
  Run this ON THE ECS after 10-install-runtime.ps1.

  Unpacks stock-ecs-bundle.zip into C:\StockMonitor, installs deps and builds.
  If the bundle was created with -Prebuilt it already contains node_modules/.next
  and this script skips npm install/build.
#>
param(
  [string]$Root = 'C:\StockMonitor',
  [string]$Bundle = '',
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$NodeBin = 'C:\Program Files\nodejs\node.exe'
$NpmCmd  = 'C:\Program Files\nodejs\npm.cmd'
$PyBin   = 'C:\Program Files\Python310\python.exe'

if (-not $Bundle) { $Bundle = Join-Path $Root 'stock-ecs-bundle.zip' }
if (-not (Test-Path $Bundle)) { throw "Bundle not found: $Bundle" }
if (-not (Test-Path $NodeBin)) { throw "Node missing. Run 10-install-runtime.ps1 first." }
if (-not (Test-Path $PyBin)) { throw "Python missing. Run 10-install-runtime.ps1 first." }

$stage = Join-Path $env:TEMP ('stock-deploy-' + [guid]::NewGuid().ToString('N'))
Write-Host "Expanding $Bundle"
Expand-Archive -Path $Bundle -DestinationPath $stage -Force

$appSrc = Join-Path $stage 'app'
if (-not (Test-Path $appSrc)) { throw 'Bundle is missing the app/ folder.' }

Write-Host 'Placing application source...'
$app = Join-Path $Root 'app'
New-Item -ItemType Directory -Path $Root, $app -Force | Out-Null
robocopy $appSrc $app /E /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy app failed: $LASTEXITCODE" }

Write-Host 'Placing payload (data / bin / cloudflared)...'
foreach ($pair in @(
  @{ Src = 'data'; Dst = (Join-Path $Root 'data') },
  @{ Src = 'bin'; Dst = (Join-Path $Root 'bin') },
  @{ Src = 'cloudflared'; Dst = (Join-Path $Root '.cloudflared') }
)) {
  $src = Join-Path $stage ('payload\' + $pair.Src)
  if (Test-Path $src) {
    New-Item -ItemType Directory -Path $pair.Dst -Force | Out-Null
    Copy-Item (Join-Path $src '*') $pair.Dst -Recurse -Force
  }
}
New-Item -ItemType Directory -Path (Join-Path $Root 'state') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $Root 'data\reports') -Force | Out-Null

$frontend = Join-Path $app 'frontend'
$backend = Join-Path $app 'backend'
$prebuilt = (Test-Path (Join-Path $frontend 'node_modules')) -and (Test-Path (Join-Path $frontend '.next\BUILD_ID'))

if ($prebuilt) {
  Write-Host 'Prebuilt frontend detected: skipping npm ci / next build.'
} elseif ($SkipBuild) {
  Write-Host 'SkipBuild set: frontend will NOT be built. Remember to ship .next before starting.'
} else {
  Write-Host 'Installing frontend dependencies...'
  Push-Location $frontend
  try {
    & $NpmCmd ci --registry=https://registry.npmmirror.com
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed: $LASTEXITCODE" }
    Write-Host 'Building frontend (2 GB RAM: expect 5-15 min)...'
    $env:NODE_OPTIONS = '--max-old-space-size=1536'
    & $NpmCmd run build
    if ($LASTEXITCODE -ne 0) { throw "next build failed: $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

Write-Host 'Installing backend dependencies...'
Push-Location $backend
try {
  & $PyBin -m pip install -r requirements.txt
  if ($LASTEXITCODE -ne 0) { throw "pip install failed: $LASTEXITCODE" }
} finally {
  Pop-Location
}

Remove-Item $stage -Recurse -Force
Write-Host ''
Write-Host 'Deploy finished.'
Write-Host "  app      : $app"
Write-Host "  data     : $Root\data"
Write-Host "  bin      : $Root\bin"
Write-Host "  tunnel   : $Root\.cloudflared"
Write-Host 'Next: run ops\ecs\30-configure.ps1'
