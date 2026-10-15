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

## 访问密码

这个项目**没有用户体系**，但对外暴露的是「用我的豆包付费 Key 调 AI」+
全市场扫描接口。域名一旦解析出去，谁拿到地址都能直接刷。所以加了一层密码。

- 密码写在 `frontend/.env.local`（已在 `.gitignore` 中，不会进 git）
- `frontend/src/proxy.ts` 做校验；`frontend/src/app/api/session` 负责发/清会话 cookie
- cookie 是**签名**的（HMAC-SHA256），不是把用户名明文放进去 ——
  否则别人手动塞一个 cookie 就能绕过密码。改密码后所有旧会话立即失效。
- **未登录时是 307 跳转到站内 `/login` 页**，不是浏览器原生 Basic Auth 弹窗。
  原生弹窗那个框由浏览器绘制，样式不可控（系统白底灰框），和站点的深色
  金融终端风格完全打架，部分 App 内置浏览器还不弹 —— 用户看到的是
  「网站坏了」而不是「需要登录」。
- 登录后带签名 cookie；顶栏右侧有「退出」按钮（DELETE /api/session 清 cookie）。
- 深链接会被记住：访问 `/watchlist` 未登录会跳到 `/login?next=/watchlist`，
  登录后自动回到原页面。

> 这个 Next 版本（16.x）middleware 已改名 **proxy**，导出函数名必须是 `proxy`。
> 项目根目录的 `AGENTS.md` 特意提醒过这个版本有破坏性变更。

### 换密码

改 `frontend/.env.local` 里的 `SITE_PASSWORD`，然后重启前端：

```powershell
Stop-Process -Id (Get-NetTCPConnection -State Listen -LocalPort 3000).OwningProcess -Force
# 守护会在 30 秒内自动拉起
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
- [ ] 密码已改成不是你随口说的那个默认值
