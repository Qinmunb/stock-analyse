#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
  One-shot ECS deployment: runtime -> unpack/build -> configure/autostart.

  Put stock-ecs-bundle.zip in C:\StockMonitor, put this folder at C:\StockMonitor\ops-ecs,
  then run:

    powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\setup-all.ps1

  The tunnel is NOT started automatically: start it only after the laptop side is stopped
  (see 迁移到ECS.md section 7). Use -StartTunnel to do both in one go.
#>
param(
  [string]$Root = 'C:\StockMonitor',
  [string]$Bundle = '',
  [switch]$SkipBuild,
  [switch]$StartTunnel
)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
if (-not $Bundle) { $Bundle = Join-Path $Root 'stock-ecs-bundle.zip' }
if (-not (Test-Path $Bundle)) { throw "Bundle not found: $Bundle" }

$script:sw = [System.Diagnostics.Stopwatch]::StartNew()
function Stage([string]$text) {
  Write-Host ''
  Write-Host ('==== ' + $text + ' ====')
}

Stage '1/4 Runtime (Node 24 + Python 3.10 + mirrors)'
& (Join-Path $here '10-install-runtime.ps1')

Stage '2/4 Deploy (unpack + npm/pip + build)'
$deployArgs = @{ Root = $Root; Bundle = $Bundle }
if ($SkipBuild) { $deployArgs.SkipBuild = $true }
& (Join-Path $here '20-deploy.ps1') @deployArgs

Stage '3/4 Configure (env + tunnel config + scheduled tasks)'
& (Join-Path $here '30-configure.ps1') -Root $Root

Stage '4/4 Start app and wait for local health'
Start-ScheduledTask -TaskName 'StockMonitor-Supervisor'
$ok = $false
for ($i = 1; $i -le 30; $i++) {
  Start-Sleep -Seconds 5
  $b = $false; $f = $false
  try { $b = (Invoke-WebRequest 'http://127.0.0.1:8000/api/health' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { }
  try { $f = (Invoke-WebRequest 'http://127.0.0.1:3000/login' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { }
  if ($b -and $f) { $ok = $true; break }
  Write-Host ("  waiting... backend={0} frontend={1}" -f $b, $f)
}

if (-not $ok) {
  Write-Warning 'Local services did not come up. Check C:\StockMonitor\state\supervisor.log'
} else {
  Write-Host 'Local services are healthy.'
}

if ($StartTunnel) {
  Stage 'Starting tunnel'
  Start-ScheduledTask -TaskName 'StockMonitor-Tunnel'
  Start-ScheduledTask -TaskName 'StockMonitor-Guard'
  Start-Sleep -Seconds 15
}

Write-Host ''
Write-Host ('Done in {0:N0}s. Health snapshot:' -f $sw.Elapsed.TotalSeconds)
& (Join-Path $here '90-health.ps1') -Root $Root

if (-not $StartTunnel) {
  Write-Host ''
  Write-Host 'NEXT (cutover):'
  Write-Host '  1. Verify local services are healthy above.'
  Write-Host '  2. Stop the laptop watchdogs + cloudflared (see 迁移到ECS.md section 7).'
  Write-Host '  3. On the ECS run:'
  Write-Host "     Start-ScheduledTask -TaskName 'StockMonitor-Tunnel'"
  Write-Host "     Start-ScheduledTask -TaskName 'StockMonitor-Guard'"
}
