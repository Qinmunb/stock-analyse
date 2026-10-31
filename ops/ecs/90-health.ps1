#Requires -Version 5.1
<#
  Health check for the ECS deployment. Read-only.

  Usage:
    powershell -ExecutionPolicy Bypass -File ops\ecs\90-health.ps1
#>
param(
  [string]$Root = 'C:\StockMonitor',
  [string]$PublicUrl = 'https://stock.qmapi.xyz/login'
)

$state = Join-Path $Root 'state'
function Line($k, $v) { Write-Host ("{0,-22} {1}" -f $k, $v) }

Write-Host '=== Ports ==='
foreach ($port in 3000, 8000) {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { Line ":$port" "LISTENING pid=$($conn.OwningProcess)" } else { Line ":$port" 'CLOSED' }
}

Write-Host ''
Write-Host '=== Processes ==='
$cf = Get-Process cloudflared -ErrorAction SilentlyContinue
Line 'cloudflared' ($(if ($cf) { ($cf | ForEach-Object { $_.Id }) -join ',' } else { 'NOT RUNNING' }))
$nodes = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*ops\*' }
Line 'ops watchers' ($(if ($nodes) { ($nodes | ForEach-Object { $_.ProcessId }) -join ',' } else { 'NONE' }))

Write-Host ''
Write-Host '=== HTTP probes ==='
function Probe($name, $url) {
  try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 20
    Line $name ("HTTP " + $r.StatusCode)
    return $r
  } catch {
    Line $name ("FAILED: " + $_.Exception.Message)
    return $null
  }
}
Probe 'backend /api/health' 'http://127.0.0.1:8000/api/health' | Out-Null
Probe 'frontend /login'     'http://127.0.0.1:3000/login'    | Out-Null
$pub = Probe 'public /login' $PublicUrl
if ($pub -and ($pub.Content -match 'Error\s*1033')) {
  Write-Warning 'Public page contains Cloudflare 1033: tunnel is up but origin is unreachable.'
}

Write-Host ''
Write-Host '=== Scheduled tasks ==='
Get-ScheduledTask -TaskName 'StockMonitor-*' -ErrorAction SilentlyContinue |
  ForEach-Object { Line $_.TaskName ([string]$_.State) }

Write-Host ''
Write-Host '=== Recent logs ==='
foreach ($f in 'supervisor.log', 'tunnel-watchdog.log', 'resume-guard.log') {
  $p = Join-Path $state $f
  Write-Host "--- $f ---"
  if (Test-Path $p) { Get-Content $p -Tail 5 } else { Write-Host '(missing)' }
}
