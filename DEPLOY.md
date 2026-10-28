# 股票监测站点 · 部署与运维手册

> 公网地址：https://stock.qmapi.xyz
> 部署方式：本机服务器 + Cloudflare Tunnel（无需公网 IP、无需备案）
> 文档更新：2026-10-24

---

## 一、架构总览

```
   浏览器
     |  https
     v
Cloudflare 边缘 (stock.qmapi.xyz)
     |
Cloudflare Tunnel  (cloudflared, 协议 http2)
     |  http://127.0.0.1:3000
     v
Next.js 前端  :3000   (生产模式 next start)
     |
     |  http://127.0.0.1:8000
     v
FastAPI 后端  :8000   (uvicorn)
     |
     +-- 账号库: %LOCALAPPDATA%\StockMonitor\data\users.db
```

四个进程，两个守护：

| 进程 | 说明 | 谁拉起 |
|---|---|---|
| `node next start -p 3000` | 前端 | stock-supervisor |
| `python -m uvicorn` | 后端 | stock-supervisor |
| `cloudflared tunnel run relay` | 隧道 | tunnel-watchdog |
| `stock-supervisor.cjs` | 前后端守护 | 开机自启 / 手动 |
| `tunnel-watchdog.cjs` | 隧道守护 | 开机自启 / 手动 |

---

## 二、关键路径一览

| 用途 | 路径 |
|---|---|
| 项目根目录 | `C:\Users\dell\Desktop\股票监测` |
| 前端 | `C:\Users\dell\Desktop\股票监测\frontend` |
| 后端 | `C:\Users\dell\Desktop\股票监测\backend` |
| Node | `D:\Environment\nodejs\node.exe` |
| Python | `C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe` |
| cloudflared | `C:\Users\dell\AppData\Local\AiRelayStation\cloudflared.exe` |
| 隧道配置 | `C:\Users\dell\.cloudflared\config.yml` |
| 隧道凭证 | `C:\Users\dell\.cloudflared\4c44a878-707e-4f5d-8641-cd85faf3ed78.json` |
| 守护脚本 | 仓库 `ops/`（日志与锁仍在 `C:\Users\dell\AppData\Local\StockMonitor`） |
| 账号库 | `C:\Users\dell\AppData\Local\StockMonitor\data\users.db` |
| 日志 | `C:\Users\dell\AppData\Local\StockMonitor\*.log` |
| 桌面启动器 | `C:\Users\dell\Desktop\启动股票站.cmd` |

---

## 三、首次部署（从零到上线）

### 第 1 步：装运行时

```powershell
node -v          # 需要 Node 20+
python --version # 需要 Python 3.10+
```

本机实际路径：

- Node: `D:\Environment\nodejs\node.exe`
- Python: `C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe`

### 第 2 步：装项目依赖

```powershell
cd "C:\Users\dell\Desktop\股票监测\frontend"
npm install

cd "C:\Users\dell\Desktop\股票监测\backend"
& "C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe" -m pip install -r requirements.txt
```

### 第 3 步：配置环境变量

`frontend\.env.local`：

```
NEXT_PUBLIC_BACKEND_URL=http://localhost:8000

# 站点认证 —— 多用户模式
SITE_ALLOW_REGISTER=1

# 旧单密码模式（应急通道，多用户库有账号后走账号登录）
SITE_USER=
SITE_PASSWORD=
```

要点：

- 账号存 `%LOCALAPPDATA%\StockMonitor\data\users.db`，**不在项目目录里**，不会进 git。
- **第一个注册的人自动成为管理员。**
- 注册限流：只统计成功建号，每 IP 每小时 20 个，真实 IP 取 `CF-Connecting-IP`。
- `SITE_ALLOW_REGISTER=0` 可随时关掉公开注册。

`backend\.env` 里放行情源等后端配置（akshare 等），按需填写。

### 第 4 步：构建前端

```powershell
cd "C:\Users\dell\Desktop\股票监测\frontend"
npm run build
```

生产模式必须先 build，否则 `next start` 会报错或跑空壳。

### 第 5 步：本地自测

```powershell
# 终端 1 —— 后端
cd "C:\Users\dell\Desktop\股票监测\backend"
& "C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe" -m uvicorn main:app --host 127.0.0.1 --port 8000

# 终端 2 —— 前端
cd "C:\Users\dell\Desktop\股票监测\frontend"
& "D:\Environment\nodejs\node.exe" node_modules\next\dist\bin\next start -p 3000
```

验证：

```
http://127.0.0.1:8000/api/health   -> 200
http://127.0.0.1:3000/login        -> 200
```

### 第 6 步：配置 Cloudflare Tunnel

安装 cloudflared，登录后创建隧道：

```powershell
cloudflared tunnel login
cloudflared tunnel create relay
```

写入 `C:\Users\dell\.cloudflared\config.yml`：

```yaml
tunnel: relay
credentials-file: C:\Users\dell\.cloudflared\4c44a878-707e-4f5d-8641-cd85faf3ed78.json
protocol: http2
ingress:
  - hostname: stock.qmapi.xyz
    service: http://127.0.0.1:3000
    originRequest:
      connectTimeout: 30s
  - service: http_status:404
```

把域名指向隧道：

```powershell
cloudflared tunnel route dns relay stock.qmapi.xyz
```

**`protocol: http2` 必须写。** 本机所在网络屏蔽了 Cloudflare 的 QUIC 协议，
用默认 QUIC 会反复出现 `failed to dial edge with quic: timeout`，
隧道一建就断，站点显示 **Error 1033**。这是本部署最关键的一行配置。

### 第 7 步：加开机自启

两个启动项放进 `开始菜单 -> 启动`：

`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`

| 文件 | 作用 |
|---|---|
| `ops/StockMonitor.vbs` | 拉起 `ops/stock-supervisor.cjs`（前后端守护） |
| `ops/TunnelWatchdog.vbs` | 拉起 `ops/tunnel-watchdog.cjs`（隧道守护） |
| `ops/ResumeGuard.vbs` | 拉起 `ops/resume-guard.cjs`（睡眠唤醒后兜底自愈） |

三层守护的分工：

- `stock-supervisor` 管进程级崩溃（uvicorn 崩了、next 崩了）
- `tunnel-watchdog` 管隧道掉线
- `resume-guard` 管**整机睡眠后进程没回来**这种前两者管不到的情况，
  它从公网探测，缺什么补什么

> 睡眠是这台机器上站点掉线的头号原因。日志里
> `Microsoft-Windows-Kernel-Power` 的 506/507 事件（进入/退出待机）
> 就是证据。如果发现站点又挂了，先查 `resume-guard.log` 有没有记录。

---

## 四、日常启动

### 方式 A：桌面一键（推荐给非技术场景）

双击桌面 **`启动股票站`**。

脚本会依次：检查隧道 → 检查守护 → 缺哪个补哪个 → 等前端就绪 → 打印状态。

### 方式 B：命令行

```powershell
# 前后端守护
Start-Process "D:\Environment\nodejs\node.exe" `
  -ArgumentList "C:\Users\dell\Desktop\股票监测\ops\stock-supervisor.cjs" -WindowStyle Hidden

# 隧道守护
Start-Process "D:\Environment\nodejs\node.exe" `
  -ArgumentList "C:\Users\dell\Desktop\股票监测\ops\tunnel-watchdog.cjs" -WindowStyle Hidden
```

### 方式 C：手动单起（调试用）

```powershell
# 隧道
cd C:\Users\dell\.cloudflared
& "C:\Users\dell\AppData\Local\AiRelayStation\cloudflared.exe" tunnel run relay

# 前端
cd "C:\Users\dell\Desktop\股票监测\frontend"
& "D:\Environment\nodejs\node.exe" node_modules\next\dist\bin\next start -p 3000

# 后端
cd "C:\Users\dell\Desktop\股票监测\backend"
& "C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe" -m uvicorn main:app --host 127.0.0.1 --port 8000
```

---

## 五、两个守护进程

### resume-guard.cjs（兜底自愈）

- **存在的理由：这台笔记本会频繁进入 Modern Standby（S0 低功耗待机）。**
  日志显示一个下午就有四轮睡眠/唤醒。Windows 挂起进程后，
  我们的 node 守护和 cloudflared 子进程经常不会回来，站点就静默下线，
  直到有人发现。
- 做法：每 60 秒请求**公网**地址（不是 localhost —— 客户能不能打开才是关键），
  检查响应体里有没有 `1033`（Cloudflare 错误页也返回 200，只看状态码会误判）。
- 连续 3 次失败才动手修复，并区分故障类型：DNS 抖动只等待，1033 只重启隧道，
  源站 5xx 才重启应用；默认 5 分钟修复冷却。
- 修复时逐个检查：前端端口、后端端口、两个守护进程，缺哪个补哪个。
- 单实例：锁端口 `9352`。
- 日志：`resume-guard.log`

### stock-supervisor.cjs（前后端）

- 单实例：抢锁端口 `9350`，抢不到就退出，不会重复启动。
- 保活：后端或前端退出 → 退避重拉（3s → 60s）。
- 健康检查：每 30 秒探端口并请求 `/api/health`、`/login`，连续 3 次不健康才重启。
- 端口被别的实例占用时只监控不接管。
- 日志：`supervisor.log`

### tunnel-watchdog.cjs（隧道）

- 单实例：抢锁端口 `9351`。
- 每 15 秒用 `tasklist` 查 `cloudflared.exe` 是否活着；每 60 秒同时校验公网页。
- 掉了就重连，退避 5s → 45s。
- **用 `wscript.exe` 启动隧道**，不弹控制台窗口（用 `cmd /c start /B` 会一直弹黑窗）。
- 日志：`tunnel-watchdog.log`

---

## 六、排障手册

| 现象 | 原因 | 处理 |
|---|---|---|
| 浏览器显示 **Error 1033** | 隧道进程没跑 | 双击桌面 `启动股票站`；或看 `tunnel-watchdog.log` |
| 隧道反复掉线 | QUIC 被墙，配置缺 `protocol: http2` | 检查 `config.yml`，补上后重启隧道 |
| 本地 3000/8000 通，公网不通 | 只有隧道挂了 | 重启 cloudflared 或 tunnel-watchdog |
| 本地也 502 | 前端没编译完 | Next.js 生产模式首次启动要 40-60 秒，等一下再测 |
| 前端报 `EADDRINUSE :::3000` | 端口被占 | 结束占用的 node 进程，让守护重新拉 |
| 桌面脚本一闪而过 | 窗口被关掉 | 脚本用 `wscript` 拉子进程，窗口关了也不影响服务 |
| 注册不了 | `SITE_ALLOW_REGISTER` 被关 | 改回 `1` 并重启前端 |
| 守护日志刷 `tunnel is DOWN` | 误判（已修） | 现在只在状态真正翻转时记录 |
| 睡醒后站点整个没了 | 待机把进程挂起后没恢复 | `resume-guard.cjs` 会自动补齐；查 `resume-guard.log` |

### 快速诊断命令

```powershell
# 看端口
netstat -ano | findstr "LISTENING" | findstr ":3000 :8000"

# 看进程
Get-Process cloudflared
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*stock-supervisor*' -or $_.CommandLine -like '*tunnel-watchdog*' } |
  Select-Object ProcessId, CommandLine

# 三连测
Invoke-WebRequest http://127.0.0.1:8000/api/health -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:3000/login -UseBasicParsing
Invoke-WebRequest https://stock.qmapi.xyz/login -UseBasicParsing
```

**注意**：`curl` 测公网会返回 200，但 Cloudflare 的错误页也是 200，
必须检查内容里有没有 `1033` 才算真通。

---

## 七、更新代码后

```powershell
cd "C:\Users\dell\Desktop\股票监测\frontend"
npm run build
```

然后重启前端：

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*stock-supervisor*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

守护会在 30 秒内把前端拉起来（会先重新 build 过一次，请预留编译时间）。

后端改动同理，重启 `stock-supervisor` 即可。

---

## 八、常用管理命令

```powershell
# 重新构建前端
cd "C:\Users\dell\Desktop\股票监测\frontend"; npm run build

# 重启全部（推荐用守护自动恢复）
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*stock-supervisor*' -or $_.CommandLine -like '*tunnel-watchdog*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
# 然后双击桌面 启动股票站.cmd

# 备份账号库（WAL 模式必须用 sqlite3 .backup，直接复制主文件可能丢最近事务）
sqlite3 "C:\Users\dell\AppData\Local\StockMonitor\data\users.db" `
  ".backup 'C:\Users\dell\AppData\Local\StockMonitor\data\users.db.bak'"

# 恢复 DNS（如果误删了）
cloudflared tunnel route dns relay stock.qmapi.xyz
```

---

## 九、安全提醒

1. **账号库不要提交到 git。** 它在 `%LOCALAPPDATA%`，本来就在项目外。
2. **不要随便删 API Key / 清库。** 误删 `api_keys` 表会导致 HTTP 401。
3. **不要重置管理员密码**，除非用户明确同意。
4. **对外商用前确认**：用户协议页面、隐私政策、经营资质。
5. **本机是服务器**：电脑关机 = 站点下线。长期商用建议迁到云服务器（月费几十块）。
