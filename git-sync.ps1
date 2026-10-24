# ============================================================
#  一键同步到 GitHub
#  用法：右键本文件 -> "使用 PowerShell 运行"
#  或在 PowerShell 里执行：  .\git-sync.ps1
# ============================================================

$ErrorActionPreference = "Stop"
$REPO = "C:\Users\dell\Desktop\" + [char]0x80A1 + [char]0x7968 + [char]0x76D1 + [char]0x6D4B

Set-Location $REPO
Write-Host ""
Write-Host "============================================"
Write-Host "  Git Sync  ->  GitHub"
Write-Host "============================================"
Write-Host ""

# ---- 1. 看看有没有改动 ----
$status = git status --porcelain
if (-not $status) {
    Write-Host "  [OK] 工作区干净，没有需要提交的内容。"
    Write-Host ""
    Write-Host "  仍然可以拉取远端最新改动："
    $pull = Read-Host "  现在执行 git pull 吗? (y/N)"
    if ($pull -eq "y" -or $pull -eq "Y") {
        git pull --rebase origin main
    }
    Write-Host ""
    Read-Host "按回车关闭"
    exit 0
}

Write-Host "--- 检测到以下改动 ---"
git status --short
Write-Host ""

# ---- 2. 敏感文件检查 ----
$danger = git status --porcelain --untracked-files=all |
    Select-String -Pattern '\.env|\.db$|\.pem|credential|secret|\.key$|id_rsa'
if ($danger) {
    Write-Host "  [!!] 下面这些文件可能含敏感信息，先看一眼："
    $danger | ForEach-Object { Write-Host ("       " + $_.Line) }
    Write-Host ""
    $go = Read-Host "  确认这些没问题，继续? (y/N)"
    if ($go -ne "y" -and $go -ne "Y") {
        Write-Host "  已取消。"
        Read-Host "按回车关闭"
        exit 0
    }
    Write-Host ""
}

# ---- 3. 写提交信息 ----
Write-Host "--- 这次改了什么？（一句话，会写进 git 历史）---"
$msg = Read-Host "  > "
if ([string]::IsNullOrWhiteSpace($msg)) {
    Write-Host "  [X] 没写提交信息，已取消。"
    Read-Host "按回车关闭"
    exit 0
}
Write-Host ""

# ---- 4. 提交 ----
git add -A
if ($LASTEXITCODE -ne 0) {
    Write-Host "  [X] git add 失败"
    Read-Host "按回车关闭"
    exit 1
}
git commit -m $msg
if ($LASTEXITCODE -ne 0) {
    Write-Host "  [X] 提交失败"
    Read-Host "按回车关闭"
    exit 1
}
Write-Host ""
Write-Host "  [OK] 提交完成"
Write-Host ""

# ---- 5. 推送 ----
Write-Host "--- 推送到 GitHub ---"
git push origin main
if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "  [X] 推送失败。常见原因："
    Write-Host "      - 网络问题，重试一次即可"
    Write-Host "      - GitHub 要求密码验证，需要用 Personal Access Token"
    Write-Host ""
    Read-Host "按回车关闭"
    exit 1
}

Write-Host ""
Write-Host "  [OK] 已推送到 GitHub"
Write-Host ""
Write-Host "  仓库: https://github.com/Qinmunb/stock-analyse"
Write-Host ""
git log --oneline -3
Write-Host ""
Read-Host "按回车关闭"
