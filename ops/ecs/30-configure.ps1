#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
  Run this ON THE ECS after 20-deploy.ps1.

  1. Sets machine-wide STOCK_* variables (so SYSTEM-launched tasks see them).
  2. Rewrites cloudflared config.yml for the new paths (keeps protocol: http2).
  3. Registers three scheduled tasks that start at boot, no login required.
#>
param(
  [string]$Root = 'C:\StockMonitor'
)

$ErrorActionPreference = 'Stop'
$app = Join-Path $Root 'app'
$nodeBin = 'C:\Program Files\nodejs\node.exe'
$pyBin = 'C:\Program Files\Python310\python.exe'
$cfBin = Join-Path $Root 'bin\cloudflared.exe'
$cfDir = Join-Path $Root '.cloudflared'

foreach ($p in @($app, $nodeBin, $pyBin, $cfBin, $cfDir)) {
  if (-not (Test-Path $p)) { throw "Missing: $p (run 20-deploy.ps1 first)" }
}

Write-Host '=== 1/3 Machine environment ==='
$vars = [ordered]@{
  STOCK_PROJECT_ROOT   = $app
  STOCK_NODE_BIN       = $nodeBin
  STOCK_PYTHON_BIN     = $pyBin
  STOCK_CLOUDFLARED_BIN = $cfBin
  STOCK_CLOUDFLARED_DIR = $cfDir
  STOCK_STATE_DIR      = (Join-Path $Root 'state')
  STOCK_USERS_DIR      = (Join-Path $Root 'data')
  STOCK_NEWS_OUTPUT_DIR = (Join-Path $Root 'data\reports')
  STOCK_PUBLIC_URL     = 'https://stock.qmapi.xyz/login'
}
foreach ($k in $vars.Keys) {
  [Environment]::SetEnvironmentVariable($k, $vars[$k], 'Machine')
  Write-Host ("  {0} = {1}" -f $k, $vars[$k])
}

Write-Host ''
Write-Host '=== 2/3 cloudflared config ==='
$cfgPath = Join-Path $cfDir 'config.yml'
if (-not (Test-Path $cfgPath)) { throw "config.yml missing in $cfDir" }
$cred = Get-ChildItem $cfDir -Filter '*.json' | Select-Object -First 1
if (-not $cred) { throw "Tunnel credentials (*.json) missing in $cfDir" }

$cfg = Get-Content $cfgPath -Raw
if ($cfg -match '(?m)^credentials-file:.*$') {
  $cfg = $cfg -replace '(?m)^credentials-file:.*$', ("credentials-file: " + $cred.FullName)
} else {
  $cfg = "credentials-file: $($cred.FullName)`r`n" + $cfg
}
if ($cfg -notmatch '(?m)^protocol:') {
  $cfg = $cfg -replace '(?m)^tunnel:', "protocol: http2`r`ntunnel:"
}
if ($cfg -notmatch 'no-autoupdate') {
  $cfg = $cfg -replace '(?m)^tunnel:', "no-autoupdate: true`r`ntunnel:"
}
Set-Content -Path $cfgPath -Value $cfg -Encoding ASCII
Write-Host "Rewritten: $cfgPath"
Get-Content $cfgPath | ForEach-Object { Write-Host "  $_" }

Write-Host ''
Write-Host '=== 3/3 Scheduled tasks (boot, no login) ==='
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$wscript = "$env:SystemRoot\System32\wscript.exe"

$tasks = @(
  @{ Name = 'StockMonitor-Supervisor'; Vbs = 'StockMonitor.vbs' },
  @{ Name = 'StockMonitor-Tunnel';     Vbs = 'TunnelWatchdog.vbs' },
  @{ Name = 'StockMonitor-Guard';      Vbs = 'ResumeGuard.vbs' }
)

foreach ($t in $tasks) {
  $vbs = Join-Path $app ('ops\' + $t.Vbs)
  if (-not (Test-Path $vbs)) { throw "Missing $vbs" }
  $action = New-ScheduledTaskAction -Execute $wscript -Argument ('"' + $vbs + '"') -WorkingDirectory $app
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $trigger.Delay = 'PT60S'
  Register-ScheduledTask -TaskName $t.Name -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Force | Out-Null
  Write-Host "  registered: $($t.Name)"
}

Write-Host ''
Write-Host 'Configuration done. Start everything now without rebooting:'
Write-Host "  Start-ScheduledTask -TaskName 'StockMonitor-Supervisor'"
Write-Host "  Start-ScheduledTask -TaskName 'StockMonitor-Tunnel'"
Write-Host "  Start-ScheduledTask -TaskName 'StockMonitor-Guard'"
Write-Host 'Then run ops\ecs\90-health.ps1'
