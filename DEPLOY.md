# 线上部署（stock.qmapi.xyz）

## 现状

| 项 | 值 |
|---|---|
| 公网地址 | https://stock.qmapi.xyz |
| 访问控制 | 账号密码登录（`SITE_USER` / `SITE_PASSWORD`） |
| 前端 | Next.js 生产模式 `next start -p 3000`（仅本机） |
| 后端 | FastAPI `uvicorn main:app --port 8000`（仅本机） |
| 对外通道 | Cloudflare 命名隧道 `relay`，与中转站共用同一条隧道 |
| 域名解析 | Cloudflare DNS，CNAME 指向隧道 |
| 守护 | `stock-supervisor.cjs`，开机自启 + 崩溃自愈 |

本机跑服务器是可行的，前提是**电脑一直开机且不休眠**。这是当前方案的前提。

## 为什么 8000 端口不直接暴露

前端所有页面都通过同源 `/api/*`（Next.js Route Handler）代理去问后端，
所以后端只监听 `127.0.0.1`，公网看不到它。这样做的好处：

1. 只暴露一个域名，端口不用一个个开
2. 没有跨域问题（浏览器视角全是同源请求）
3. 后端以后加自己的鉴权/限流时，改一处即可

`frontend/src/app/api/health/route.ts` 是这套代理里新增的一个，
专门给页面顶部的「服务在线」指示灯用 —— 原来它直接 `fetch("http://127.0.0.1:8000")`，
那在域名下永远连不上（浏览器在用户机器上跑）。

## 访问控制（账号体系）

站点是**多用户账号制**，不再是一把共享密码。

| 项 | 值 |
|---|---|
| 账号库 | `%LOCALAPPDATA%\StockMonitor\data\users.db`（项目目录外，不进 git） |
| 密码哈希 | scrypt（N=16384, r=8, p=1），格式 `scrypt$N$r$p$salt$hash` |
| 会话 | httpOnly cookie `stock_session`，服务端只存 `sha256(token)` |
| 会话有效期 | 30 天 |
| 开放注册 | `SITE_ALLOW_REGISTER=1` 开关控制 |

### 开关（都在 `frontend/.env.local`）

```bash
SITE_ALLOW_REGISTER=1     # 1=开放注册，删掉或改 0=关闭（返回 403）
SITE_INVITE_CODE=         # 可选：设了之后注册必须填对邀请码，做封闭注册
```

新注册用户一律 `role=user`。**第一个注册的人自动成为 `admin`**
（`countUsers() === 0` 时判定），所以部署完要你自己去注册，抢注不到管理员。
用测试脚本注册完记得把测试账号删掉，否则管理员位就落到脚本手里了。

### 为什么账号存在项目目录外

1. 项目在桌面中文路径下，`.gitignore` 规则容易漏 —— 账号表进 git 等于把口令
   哈希一起提交了。放在 `%LOCALAPPDATA%` 根本不会被 git 看见；
2. 换机器 / 重装项目时账号不丢。

### 为什么不用中转站那套「加盐 sha256」

sha256 太快了，现代显卡每秒几百亿次 —— 库一旦泄露（备份落到网盘、sqlite 文件
被人拿走），纯 sha256 几分钟就能爆破弱密码。这里用 scrypt（内存硬函数），
成本可调，是口令存储的正确默认。

### 认证为什么不放后端 uvicorn

认证发生在 `proxy` 和 Route Handler 里（Next 进程内）。如果账号表由 uvicorn 管，
就等于让认证反过来依赖它在线 —— 后端一挂，全站人谁都登不进来。
账号存储必须和认证逻辑在同一进程里。`proxy` 默认就是 Node runtime，
`node:sqlite` 可直接用，零依赖。

### 防批量注册

`src/lib/register-limit.ts`：按 IP 的内存滑动窗口，**每 IP 每小时最多成功注册 20 个**。

**只统计成功建号的请求**，失败的尝试（密码不一致、账号重名、格式不对）
一律不消耗配额。这一点很关键：早期版本统计所有尝试，结果同一 IP 下
正常用户输错两次就把额度用光，注册直接被挡 —— 那是设计缺陷，不是防刷需要。

IP 取 `CF-Connecting-IP`，取不到才退 `x-forwarded-for`。实测隧道正常：

```
GET /api/debug/ip
{"resolvedIp":"112.24.146.255","headers":{"cf-connecting-ip":"112.24.146.255",...}}
```

所以限流是**按人**算的，不是全站共用一个桶（后者一旦发生，第 20 个注册者
之后所有人都注册不了）。`/api/debug/ip` 就是为了随时能确认这一点 ——
如果哪天 `resolvedIp` 变成 `unknown`，说明隧道配置变了，日志里会打警告。

内存窗口对本场景足够，且重启即清空。

### 手机端（窄屏）

登录页在 390px 这类窄屏上有过横向溢出：右侧被裁、密码框的「显示」按钮点不到。
两个根因，都已修：

1. **`.auth` 的 grid 列用了裸 `fr`** —— grid 子项默认 `min-width:auto`，
   内容（长句、nowrap 元素）会把列撑得比视口还宽。改成 `minmax(0, 1.15fr)`
   并给两个子项加 `min-width: 0`；
2. **`.auth-logo` 是 `inline-flex` 且没换行** —— 「盘前. + PRE-MARKET TERMINAL」
   这一行（13.5px + .22em 字距 ≈ 16.5px/字符）本身就比 390px 宽。
   改成 `flex` + `flex-wrap: wrap` + `min-width: 0`。

另外加了 `@media (max-width: 560px)`：品牌区压到最小，首屏直接是表单；
输入框字号下限 16px（小于它 iOS Safari 会自动放大页面，登录时很烦）。

### 登录失败诊断

登录/注册失败时，页面下方会显示一行低调的诊断信息：

```
诊断  HTTP 401 | ua=iPhone... | screen=390x844 | tz=Asia/Shanghai | secure=true
```

手机上打不开时没法看控制台，用户也不会描述到底是「转圈」「白屏」还是
「密码错」。这一行是唯一的信息出口 —— 用户截图发过来就能定位。

### 顶栏

登录后顶栏右侧显示当前用户名，管理员额外带 `ADMIN` 标记，旁边是「退出」按钮。

### 应急通道

`SITE_USER` / `SITE_PASSWORD` 保留为单密码模式，仅在**账号库完全为空**且这两个
都非空时生效（正常情况留空即可）。留着的意义是：万一账号库坏了、你自己也登不
进来，还有一条路进站。

### 账号管理

目前没有管理界面，用命令行：

```powershell
node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.env.LOCALAPPDATA+'\\StockMonitor\\data\\users.db');console.log(d.prepare('SELECT id,username,role,status FROM users').all())"
```

停用某账号（而不是删掉，保留其数据痕迹）：

```sql
UPDATE users SET status='disabled' WHERE username='xxx';
```

删号：

```sql
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username='xxx');
DELETE FROM users WHERE username='xxx';
```

## 日常运维

### 查看状态

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000,8000
Get-Content "$env:LOCALAPPDATA\StockMonitor\supervisor.log" -Tail 30
```

### 出问题了先看这个日志

`%LOCALAPPDATA%\StockMonitor\supervisor.log` 会记录：
每次启动、崩溃退出、重启、健康检查失败。客户说「打不开」时先看它。

前端/后端的 stdout 与 stderr 分别在同目录的
`frontend.out.log` / `frontend.err.log` / `backend.out.log` / `backend.err.log`。

### 改完前端代码要重新构建

守护跑的是**生产构建**，改代码后必须重新 build 才生效：

```powershell
cd "C:\Users\dell\Desktop\股票监测\frontend"
npm run build
Stop-Process -Id (Get-NetTCPConnection -State Listen -LocalPort 3000).OwningProcess -Force
```

### 隧道

和 AI 中转站共用 Cloudflare 命名隧道 `relay`（`~/.cloudflared/config.yml`）。
改完 config 后要重启隧道：结束 `cloudflared` 进程，再跑开机启动项里的
`AiRelayNamedTunnel.vbs`。

`config.yml` 里两个域名：

```yaml
- hostname: api.qmapi.xyz     # AI 中转站 -> 127.0.0.1:8787
- hostname: stock.qmapi.xyz   # 股票监测 -> 127.0.0.1:3000
```

## 本地开发照旧

`launch.bat` 仍然可用。本机访问（`localhost`）不受密码影响，
所以平时开发不用登录。

## 上线前要确认的事

- [ ] 电脑接了电且**关闭了睡眠/休眠**（笔记本合盖会断服务）
- [ ] 豆包 API 余额充足（每次 AI 研判都真扣钱）
- [ ] 域名已在工信部备案（.xyz 需要），否则可能被运营商拦
- [ ] **你自己去注册第一个账号**（第一个注册的自动是管理员，别人抢不到）
- [ ] 想做封闭注册的话，设 `SITE_INVITE_CODE` 并把 `SITE_ALLOW_REGISTER` 留着
- [ ] 分享链接时用 `/login?mode=register`，比手打地址靠谱

