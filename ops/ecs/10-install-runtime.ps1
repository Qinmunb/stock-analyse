#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
  Run this ON THE ECS (Windows Server 2022, admin PowerShell).

  Installs Node.js 24 (node:sqlite support) and Python 3.10, sets China mirrors.
  Safe to re-run: it skips components that are already present.
#>
$ErrorActionPreference = 'Stop'

$NodeVersion = 'v24.15.0'
$NodeMsiUrls = @(
  "https://npmmirror.com/mirrors/node/$NodeVersion/node-$NodeVersion-x64.msi",
  "https://mirrors.aliyun.com/nodejs-release/$NodeVersion/node-$NodeVersion-x64.msi",
  "https://mirrors.huaweicloud.com/nodejs/$NodeVersion/node-$NodeVersion-x64.msi"
)
$PyVersion = '3.10.11'
$PyUrls = @(
  "https://mirrors.huaweicloud.com/python/$PyVersion/python-$PyVersion-amd64.exe",
  "https://mirrors.aliyun.com/python-release/windows/python-$PyVersion-amd64.exe"
)
$PyDir = 'C:\Program Files\Python310'

$cache = Join-Path $env:TEMP 'stock-ecs-runtime'
New-Item -ItemType Directory -Path $cache -Force | Out-Null

function Refresh-Path {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $env:Path = $machine + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Download-First([string[]]$urls, [string]$outFile) {
  if (Test-Path $outFile) { return }
  foreach ($u in $urls) {
    try {
      Write-Host "Downloading $u"
      Invoke-WebRequest -Uri $u -OutFile $outFile -UseBasicParsing -TimeoutSec 600
      return
    } catch {
      Write-Warning "Failed: $u ($($_.Exception.Message))"
      if (Test-Path $outFile) { Remove-Item $outFile -Force }
    }
  }
  throw "All mirrors failed for $outFile"
}

Write-Host '=== 1/4 Node.js ==='
$nodeOk = $false
try {
  $v = (& node -v) 2>$null
  if ($v -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22) { $nodeOk = $true }
} catch { }
if ($nodeOk) {
  Write-Host "Node already present: $v"
} else {
  $msi = Join-Path $cache 'node.msi'
  Download-First $NodeMsiUrls $msi
  Write-Host 'Installing Node.js...'
  Start-Process msiexec.exe -ArgumentList '/i', "`"$msi`"", '/qn', '/norestart' -Wait
  Refresh-Path
  $v = (& 'C:\Program Files\nodejs\node.exe' -v)
  Write-Host "Node installed: $v"
}
Refresh-Path

Write-Host ''
Write-Host '=== 2/4 Python 3.10 ==='
$pyOk = $false
if (Test-Path (Join-Path $PyDir 'python.exe')) {
  $pyOk = $true
  Write-Host "Python already present: $PyDir"
}
if (-not $pyOk) {
  $exe = Join-Path $cache 'python-installer.exe'
  Download-First $PyUrls $exe
  Write-Host 'Installing Python (all users, no UI)...'
  Start-Process $exe -ArgumentList '/quiet', 'InstallAllUsers=1', 'PrependPath=1', 'Include_pip=1', 'Include_test=0', 'Include_launcher=1', "TargetDir=`"$PyDir`"" -Wait
  if (-not (Test-Path (Join-Path $PyDir 'python.exe'))) { throw "Python install failed; check $cache\python-installer.exe" }
  Write-Host 'Python installed.'
}
Refresh-Path

Write-Host ''
Write-Host '=== 3/4 China mirrors ==='
& (Join-Path $PyDir 'python.exe') -m pip install --upgrade pip -i https://mirrors.aliyun.com/pypi/simple/ --trusted-host mirrors.aliyun.com | Out-Host
$pipDir = 'C:\ProgramData\pip'
New-Item -ItemType Directory -Path $pipDir -Force | Out-Null
@"
[global]
index-url = https://mirrors.aliyun.com/pypi/simple/
trusted-host = mirrors.aliyun.com
timeout = 120
"@ | Set-Content -Path (Join-Path $pipDir 'pip.ini') -Encoding ASCII
npm config set registry https://registry.npmmirror.com
Write-Host 'Mirrors configured (pip: aliyun, npm: npmmirror).'

Write-Host ''
Write-Host '=== 4/4 Pagefile check (build needs headroom on 2 GB) ==='
$pf = Get-CimInstance Win32_PageFileUsage -ErrorAction SilentlyContinue
if ($pf) {
  $totalMb = ($pf | Measure-Object -Property AllocatedBaseSize -Sum).Sum
  Write-Host "Pagefile total: $totalMb MB"
  if ($totalMb -lt 4096) {
    Write-Warning 'Pagefile < 4 GB. `next build` may fail with OOM. Consider enabling 4 GB of virtual memory.'
  }
} else {
  Write-Warning 'No pagefile detected. Enable 4 GB virtual memory before building.'
}

Write-Host ''
Write-Host 'Runtime ready:'
& 'C:\Program Files\nodejs\node.exe' -v
& (Join-Path $PyDir 'python.exe') -V
Write-Host 'Next: run ops\ecs\20-deploy.ps1'
