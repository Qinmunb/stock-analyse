param([string]$DevEcoHome = $env:DEVECO_HOME)
$ErrorActionPreference = 'Stop'
if (-not $DevEcoHome) { $DevEcoHome = 'C:/Program Files/Huawei/DevEco Studio' }
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$hvigor = Join-Path $DevEcoHome 'tools/hvigor/bin/hvigorw.js'
$ohpm = Join-Path $DevEcoHome 'tools/ohpm/bin/ohpm.bat'
$studioNode = Join-Path $DevEcoHome 'tools/node/node.exe'
if (-not (Test-Path -LiteralPath $hvigor) -or -not (Test-Path -LiteralPath $ohpm)) {
  throw '缺少原生鸿蒙构建工具。请安装支持 SDK 26.0.0 的 DevEco Studio，设置 DEVECO_HOME 或传入 -DevEcoHome。'
}
$buildNode = if (Test-Path -LiteralPath $studioNode) { $studioNode } else { (Get-Command node).Source }
$originalPath = $env:PATH
try {
  $env:PATH = (Split-Path $buildNode) + ';' + (Split-Path $ohpm) + ';' + $originalPath
  Push-Location $projectRoot
  try {
    & npm.cmd run bundle
    if ($LASTEXITCODE -ne 0) { throw '业务字节码构建失败' }
  } finally { Pop-Location }
  Push-Location (Join-Path $projectRoot 'harmony')
  try {
    & $ohpm install
    if ($LASTEXITCODE -ne 0) { throw '鸿蒙原生依赖安装失败' }
    & $buildNode $hvigor --mode module -p product=default -p module=entry@default -p buildMode=release assembleHap --no-daemon
    if ($LASTEXITCODE -ne 0) { throw 'HAP 构建失败，请检查 SDK、编译诊断和签名配置' }
    $packages = @(Get-ChildItem -LiteralPath 'entry/build/default/outputs/default' -Filter '*.hap' -File)
    if (-not $packages.Count) { throw '构建未产出 HAP' }
    $packages | Select-Object FullName, Length
    Write-Host '只有配置了有效签名及设备授权的 HAP 才能安装；unsigned.hap 不能直接安装。'
  } finally { Pop-Location }
} finally { $env:PATH = $originalPath }
