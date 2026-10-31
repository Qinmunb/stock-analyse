# 股票监测站 · 迁移到阿里云 ECS

> ECS：Windows Server 2022 数据中心版 · 2 核 2G · 杭州 · 公网 IP `223.4.5.62` · 试用至 2027-01-31
> 对外方式：**沿用 Cloudflare Tunnel**，域名 `stock.qmapi.xyz` 不变
> 适用项目版本：2026-10-28（Next 16 / React 19 / FastAPI / node:sqlite）

本文只讲"从笔记本搬到 ECS"。日常排障仍看 `部署手册.md`，两边不冲突。

---

## 0. 先看清变化

```
迁移前                                     迁移后
浏览器 → Cloudflare → cloudflared(笔记本)   浏览器 → Cloudflare → cloudflared(ECS)
        → Next :3000                                → Next :3000
        → FastAPI :8000                             → FastAPI :8000
        → %LOCALAPPDATA%\StockMonitor\data           → C:\StockMonitor\data
```

| 项目 | 笔记本 | ECS |
|---|---|---|
| 项目根 | `C:\Users\dell\Desktop\股票监测` | `C:\StockMonitor\app` |
| 状态/日志 | `%LOCALAPPDATA%\StockMonitor` | `C:\StockMonitor\state` |
| 账号库 | `%LOCALAPPDATA%\StockMonitor\data\users.db` | `C:\StockMonitor\data\users.db` |
| Node | `D:\Environment\nodejs` (24.15.0) | `C:\Program Files\nodejs` (24.15.0) |
| Python | `...\Python310` | `C:\Program Files\Python310` |
| cloudflared | `%LOCALAPPDATA%\AiRelayStation` | `C:\StockMonitor\bin` |
| 隧道配置 | `%USERPROFILE%\.cloudflared` | `C:\StockMonitor\.cloudflared` |
| 开机自启 | 启动文件夹 VBS | 计划任务（SYSTEM，无需登录） |

> 为什么自启要改：服务器的启动文件夹只在"有人登录桌面"后运行，重启后没人登录就永远是死的。计划任务以 SYSTEM 在开机 60 秒后拉起，才能真正 7×24。

---

## 1. 准备

1. RDP 登录 ECS，确认是管理员会话。
2. 安全组**只放行 3389**，来源填你家的公网 IP（不要 0.0.0.0/0）。
   **不要**放行 3000/8000/80/443 —— 隧道是出站连接，不需要入站端口。
3. 确认 C 盘剩余空间 ≥ 15 GB。
4. 关闭 IE 增强安全配置（服务器管理器 → 本地服务器 → IE ESC → 全部关闭），否则下载会被拦。
5. 时区确认：`tzutil /g` 应为 `China Standard Time`，不是的话 `tzutil /s "China Standard Time"`。

---

## 2. 在笔记本打包

先停本地后端，保证 `users.db` 的 WAL 落盘：

```powershell
Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

打包（默认输出到桌面 `stock-ecs-bundle.zip`）：

```powershell
cd "C:\Users\dell\Desktop\股票监测"
powershell -ExecutionPolicy Bypass -File ops\ecs\00-make-bundle.ps1
```

包里包含：项目源码（不含 node_modules/.next/.git/mobile）、`backend\.env`、`frontend\.env.local`、`users.db*`、`cloudflared.exe`、隧道 `config.yml` 与凭证 `*.json`。

> 敏感文件都在这个包里，别传到公开位置。

---

## 3. 上传到 ECS

任选一种：

- **RDP 复制粘贴**：直接在远程桌面里 Ctrl+V，约 25 MB，等一会儿。
- **RDP 磁盘映射**：mstsc → 本地资源 → 详细信息 → 驱动器，然后在服务器里从映射盘复制。
- **OSS 中转（推荐大文件）**：上传到你的 100 GB 存储包，ECS 用**同地域内网 endpoint** 下载（`oss-cn-hangzhou-internal.aliyuncs.com`），不计公网流量费。参考官方 `ossutil`。

目标位置固定为：`C:\StockMonitor\stock-ecs-bundle.zip`。

```powershell
New-Item -ItemType Directory C:\StockMonitor -Force
```

### 一键方式（推荐）

桌面的 `stock-ecs-transfer.zip` 里已经装好了两样东西：

```
stock-ecs-bundle.zip      ← 项目 + 密钥 + 账号库 + 隧道
ops-ecs\setup-all.ps1     ← 一条命令跑完 10/20/30 并自检
```

把 `stock-ecs-transfer.zip` 拖进远程桌面，**解压到 `C:\StockMonitor`**，然后在服务器管理员 PowerShell 里执行：

```powershell
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\setup-all.ps1
```

它会依次装运行时、部署构建、配置自启、拉起应用并输出健康快照。**它不会启动隧道**（切换必须手动控制），所以看到 `Local services are healthy` 后，按第 7 节继续。

> 构建失败先看第 10 节 Plan B；脚本重复执行是安全的。

---

## 4. 装运行时（服务器上）

把 `ops\ecs` 整个目录先拷到服务器任意位置（比如 `C:\StockMonitor\ops-ecs`），然后：

```powershell
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\10-install-runtime.ps1
```

脚本会：装 Node 24.15（`node:sqlite` 免 flag 的最低要求是 22.5+，别装 20）、装 Python 3.10 到 `C:\Program Files\Python310`、配阿里云 pip 源和 npmmirror、检查页面文件。

**2G 内存务必确认页面文件 ≥ 4 GB**（系统属性 → 高级 → 性能 → 虚拟内存）。否则 `next build` 大概率 OOM。

---

## 5. 部署与构建

```powershell
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\20-deploy.ps1
```

做的事：解包到 `C:\StockMonitor\app` → 复制 data/bin/cloudflared → `npm ci` → `next build` → `pip install -r requirements.txt`。

- 首次构建 5～15 分钟，期间别开浏览器和 RDP 大文件传输。
- 构建失败先看是不是 OOM；是的话走第 10 节 Plan B。

---

## 6. 配置环境与开机自启

```powershell
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\30-configure.ps1
```

它会：写机器级 `STOCK_*` 变量（SYSTEM 任务能读到）、把 `config.yml` 的凭证路径改成服务器路径（保留 `protocol: http2`、加 `no-autoupdate`）、注册三个计划任务：

| 计划任务 | 对应 | 作用 |
|---|---|---|
| `StockMonitor-Supervisor` | `StockMonitor.vbs` | 拉起/守护 Next + FastAPI |
| `StockMonitor-Tunnel` | `TunnelWatchdog.vbs` | 拉起/守护 cloudflared |
| `StockMonitor-Guard` | `ResumeGuard.vbs` | 整机级兜底自愈 |

---

## 7. 切换（关键顺序）

**先在 ECS 起应用、后切隧道**，避免同一个隧道两端同时在线分流：

```powershell
# ECS：先只起应用
Start-ScheduledTask -TaskName 'StockMonitor-Supervisor'
```

等 90 秒，在 ECS 上确认本地通了：

```powershell
Invoke-WebRequest http://127.0.0.1:8000/api/health -UseBasicParsing | Select StatusCode
Invoke-WebRequest http://127.0.0.1:3000/login -UseBasicParsing | Select StatusCode
```

两个都 200 后，**在笔记本上停掉旧隧道和守护**：

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*ops\*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
```

再回 ECS 起隧道：

```powershell
Start-ScheduledTask -TaskName 'StockMonitor-Tunnel'
Start-ScheduledTask -TaskName 'StockMonitor-Guard'
```

打开 `https://stock.qmapi.xyz/login` 验证。

---

## 8. 验证

```powershell
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\90-health.ps1
```

期望：3000/8000 LISTENING、cloudflared 在跑、三个探针 200、三个任务 Ready/Running、公网页面不含 `1033`。

然后**重启一次 ECS**，回来再跑一遍，确认"无人登录也能自启"。

---

## 9. 回滚（一分钟内）

```powershell
# ECS：停隧道与应用
'StockMonitor-Tunnel','StockMonitor-Guard','StockMonitor-Supervisor' |
  ForEach-Object { Stop-ScheduledTask -TaskName $_ }
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
Get-NetTCPConnection -LocalPort 3000,8000 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

笔记本双击 **`启动股票站`**，或按旧手册第六节方式 B 拉起。域名不用改，隧道 ID 没变，几十秒内恢复。

---

## 10. Plan B：2G 内存构建失败

在笔记本上预构建，再把产物一起打包：

```powershell
cd "C:\Users\dell\Desktop\股票监测"
powershell -ExecutionPolicy Bypass -File ops\ecs\00-make-bundle.ps1 -Prebuilt
```

`-Prebuilt` 会把 `node_modules` 和 `.next` 一并塞进包（zip 约 150–300 MB，优先用 OSS 内网传）。服务器上重新跑 `20-deploy.ps1`，它会检测到预构建产物并跳过 `npm ci / next build`。

---

## 11. 安全清单

- 安全组只开 3389，且限制来源 IP；定期查是否有陌生规则。
- 不给 3000/8000 开公网，站点只走隧道。
- 改掉 Administrator 默认密码，开启强密码。
- `C:\StockMonitor\.cloudflared\*.json`（隧道凭证）和 `backend\.env`（豆包 Key）不要外传、不要进 git。
- 服务器不要装来源不明的远程工具；RDP 用完可临时关规则。

---

## 12. 日常运维

```powershell
# 健康检查
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\90-health.ps1

# 更新代码：本机改完 → 重新打包 → 服务器重新部署（覆盖 app，不动 data/state）
powershell -ExecutionPolicy Bypass -File ops\ecs\00-make-bundle.ps1
# 上传覆盖 C:\StockMonitor\stock-ecs-bundle.zip 后：
powershell -ExecutionPolicy Bypass -File C:\StockMonitor\ops-ecs\20-deploy.ps1
Restart-ScheduledTask -TaskName 'StockMonitor-Supervisor'

# 备份账号库（先停服务再拷，WAL 才完整）
Stop-ScheduledTask -TaskName 'StockMonitor-Supervisor','StockMonitor-Guard'
Copy-Item C:\StockMonitor\data\users.db* D:\backup\ -Force
Start-ScheduledTask -TaskName 'StockMonitor-Supervisor'
Start-ScheduledTask -TaskName 'StockMonitor-Guard'
```

---

## 13. 已知坑（这台机器特有）

| 现象 | 原因 | 处理 |
|---|---|---|
| `next build` 中途被 kill | 2G 内存 + 无页面文件 | 开 4G 虚拟内存，或走 Plan B |
| 登录/注册报 sqlite 错误 | Node < 22.5，没有 `node:sqlite` | 必须 Node 24（脚本已固定） |
| 公网 1033 | 隧道没起/凭证路径错 | 看 `state\tunnel-watchdog.log`；确认 `config.yml` 里 `credentials-file` 指向 `C:\StockMonitor\.cloudflared\*.json` |
| 公网 502 但本地 200 | 前端还没编译完 | 首次等 60–90 秒 |
| 两端都能访问但时好时坏 | 笔记本和 ECS 的 cloudflared 同时在跑 | 只能留一端，按第 7 节顺序切 |
| 注册不上 | `SITE_ALLOW_REGISTER` 被关 | 改 `frontend\.env.local` 后重启前端 |
| 后台没有数据 | 服务器时钟/时区不对 | `tzutil /g` 确认中国时区，`w32tm /resync` |
| 到期后整机释放 | 试用至 2027-01-31 | 提前续费或迁走，先把 `C:\StockMonitor\data` 备份 |

**成本提醒**：隧道出站流量也算公网流量额度；2M 带宽/流量包用完后按量计费。站点用户少时一个月通常只有几百 MB。
