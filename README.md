# 股票监测 · Pre-market Operations Desk

A 股盘前决策工作台：盘前新闻聚合 + AI 综合分析 + 盘中板块监测 + 盘后自选筛选。

面向个人投资者在开盘前用最短时间浏览隔夜与盘前信息，形成当天的观察重点。

**线上站点**：https://stock.qmapi.xyz （账号制登录）

---

## 功能

### 盘前

- **盘前新闻聚合** — 顶部一键抓取财经新闻，经豆包（火山引擎 ARK）大模型综合分析与解读。抓取与 AI 研判分两段返回：新闻先落地，AI 结论随后补上，不用一起等
- **AI 综合研判** — 豆包 doubao-seed-2.0-pro，可配置 reasoning 开关（结论更稳但耗时约翻倍）

### 盘中

- **板块行情监测** — 实时板块涨跌概览，支持下钻查看板块成分股
- **大盘宽度 / 涨跌榜** — 市场情绪概览与涨跌家数
- **报价滚动条** — 顶栏实时行情 tape
- **板块站位（实时口径）** — 板块日线只到上一交易日收盘，盘中直接拿它跟个股实时涨跌并排显示会出现「个股 -4.47%、板块 +1.65%」这种自相矛盾的一行。后端用「昨收 x (1 + 当日实时%)」推出今日价，再和前 9 个收盘拼成 10 根算「今日 MA10」，得到实时口径的站位
- **自选股（按账号存储）** — 自选从 localStorage 迁到按 user_id 存的 sqlite，换设备/换浏览器也能带上。带股票搜索、K 线面板、加自选按钮

### 盘后

- **盘后自选筛选** — 收盘后扫描全市场（约 5600 只 + 90 个板块），产出三类信号清单：
  1. 五日内出现过涨停的个股（标注 T-0 ~ T-4 与涨停日）
  2. 近三日累计跌幅超过 10% 的个股
  3. 连续两个交易日收涨的板块

### 决策闭环（2026-10-28 新增）

- **盘前作战简报 `/brief`** — 一页汇总指数、宽度、情绪、板块、新闻、AI 结论与风险，可打印 / 存 PDF
- **自选预警 `/alerts`** — 按自选逐只设置 5/10 日线破位、涨跌幅阈值；触发结果实时计算
- **收盘复盘 `/review`** — 汇总自选表现、预警触发与明日观察清单

### 其他

- **交易日历** — 内置 A 股交易日判断（`trading_calendar.py`）
- **PWA 可安装** — 含 manifest 与全套图标，手机可「添加到主屏幕」
- **大屏模式** — `/screen` 页面，适合挂机看盘
- **主题切换** — 浅色 / 深色 / 跟随系统
- **移动端底部导航** — 手机端专属导航条
- **多用户账号制** — 站内注册登录，第一个注册的人自动成为管理员。注册限流：每 IP 每小时 20 个（只统计成功建号）

---

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Next.js 16 (App Router) + TypeScript + Tailwind CSS（编辑部金融终端风格，见 `DESIGN.md`） |
| 后端 | Python 3.10 + FastAPI |
| AI | 豆包 doubao-seed-2.0-pro（可配置 reasoning 开关：结论更稳但耗时约翻倍） |
| 数据 | AkShare + 东方财富 / 腾讯行情 / 新浪行情（行情、涨停池、日 K、板块序列）+ 财经新闻源 |
| 账号 | `node:sqlite`（Node 内置）+ scrypt 密码哈希 + httpOnly 会话 cookie |
| 部署 | Cloudflare Tunnel（本机服务器，无需公网 IP、无需备案） |

---

## 项目结构

```
股票监测/
├── backend/                # FastAPI 后端
│   ├── main.py             # 应用入口（CORS 允许 localhost:3000）
│   ├── config.py           # 集中配置：豆包 API、超时、路径
│   ├── news_fetcher.py     # 新闻抓取
│   ├── doubao_analyzer.py  # 豆包 AI 分析
│   ├── trading_calendar.py # A 股交易日历
│   ├── routers/
│   │   ├── news.py         #   POST /api/news/fetch | /analyze · GET /api/news/cached
│   │   ├── market.py       #   GET /api/market/overview | /sectors | /sectors/{code}/stocks · POST /api/market/refresh
│   │   └── watchlist.py    #   GET /api/watchlist | /api/watchlist/status（盘后筛选）
│   ├── services/           # 业务逻辑：market_service / watchlist_service
│   └── models/schemas.py   # Pydantic 数据模型
├── frontend/               # Next.js 前端
│   ├── src/
│   │   ├── app/            # 页面：/（盘前简报）· /watchlist · /sectors · /screen · /login
│   │   ├── app/api/        # Next 路由：认证、行情代理、自选、健康检查
│   │   ├── components/
│   │   │   ├── dashboard/  #   AiAnalysisPanel / MarketBreadth / MastheadChart / NewsFeed /
│   │   │   │              #   SectorMonitor / StockRow / GainersLosers / IndexTicker /
│   │   │   │              #   MobileHub / NewsCard
│   │   │   ├── layout/     #   MainLayout / TopNav / BottomNav / QuoteTape / ThemePicker / ThemeSync
│   │   │   └── watch/      #   MyWatchPanel / WatchCard / WatchSearch / StockPicker / KlinePanel
│   │   ├── hooks/          # useMarketOverview / useNewsData / useIndexData / useSectorMonitor /
│   │   │                   #   useWatchlist / useGainersLosers / useMyWatch / useInstallPrompt
│   │   ├── lib/            # users-db（账号+自选 sqlite）· theme · watch-store · stock-quote · auth
│   │   └── proxy.ts        # 门禁：登录校验 + 注册开关（PWA 静态资源放行）
│   └── public/
│       ├── manifest.webmanifest
│       └── icons/          # PWA 图标
├── launch.bat              # 本地开发一键启动（前后端）
├── DESIGN.md               # 视觉设计规范（配色令牌、设计语言）
├── PRODUCT.md              # 产品定位文档
└── DEPLOY.md               # 线上部署与运维手册
```

---

## 快速开始（本地开发）

### 一键启动

双击 `launch.bat`，自动拉起后端与前端并打开浏览器。

### 手动启动

**1. 后端**

```bash
cd backend
pip install -r requirements.txt
# 配置密钥：创建 backend/.env（勿提交到 git）
#   DOUBAO_API_KEY=你的火山引擎APIKey
#   DOUBAO_ENDPOINT=豆包方舟的接口地址
#   DOUBAO_MODEL=doubao-seed-2-0-pro-260215   # 可选
#   DOUBAO_THINKING=enabled                    # 可选，追求速度设 disabled
uvicorn main:app --reload --port 8000
```

**2. 前端**

```bash
cd frontend
npm install
npm run dev   # http://localhost:3000
```

前端开发服务器通过 `.env.local` 的 `NEXT_PUBLIC_BACKEND_URL` 指向后端。

本机访问不受登录门禁影响（`proxy.ts` 里 `isLocal()` 判断放过 localhost）。

---

## 账号与配置

### 站点认证

账号存在 `%LOCALAPPDATA%\StockMonitor\data\users.db`（**项目目录外，不进 git**），
用 `node:sqlite` + scrypt 密码哈希 + httpOnly 会话 cookie。

- **第一个注册的人自动成为管理员**
- 注册限流：每 IP 每小时 20 个，只统计成功建号；真实 IP 取 `CF-Connecting-IP`
- 关掉公开注册：`frontend/.env.local` 里 `SITE_ALLOW_REGISTER=0`
- 旧单密码模式（应急通道）：`SITE_USER` / `SITE_PASSWORD`，仅在多用户库完全没有账号时生效

### 前端环境变量（`frontend/.env.local`）

```
NEXT_PUBLIC_BACKEND_URL=http://localhost:8000
SITE_ALLOW_REGISTER=1
SITE_USER=
SITE_PASSWORD=
```

---

## API 文档

后端启动后访问 FastAPI 自动文档：`http://localhost:8000/docs`

Next 侧路由（前端代理层）：

| 路径 | 说明 |
|---|---|
| `/api/session` | 当前登录用户 |
| `/api/auth/register` | 注册 |
| `/api/health` | 健康检查 |
| `/api/indices` `/api/market/overview` `/api/market/sectors` | 指数与大盘概览 |
| `/api/rank` | 涨跌榜 |
| `/api/stock/search` | 股票搜索 |
| `/api/stocks/kline` `/api/stocks/universe` | K 线 / 股票池 |
| `/api/watchlist` `/api/watchlist/my` `/api/watchlist/status` | 自选 |
| `/api/news/fetch` `/api/news/analyze` `/api/news/cached` | 新闻与 AI 研判 |
| `/api/debug/ip` | 调试：取真实客户端 IP |

---

## 线上部署

已上线：**https://stock.qmapi.xyz**（账号密码登录）

架构：本机跑前后端 → Cloudflare Tunnel 对外 → 开机自启 + 崩溃自愈守护。
无需公网 IP，域名 `stock.qmapi.xyz` 走 Cloudflare DNS。

> **关键配置**：隧道必须用 `protocol: http2`。
> 本机所在网络屏蔽了 Cloudflare 的 QUIC 协议，用默认 QUIC 会反复
> `failed to dial edge with quic: timeout`，隧道一建就断，站点显示 **Error 1033**。

完整部署、启动顺序、排障手册见 **[DEPLOY.md](./DEPLOY.md)**。

---

## 说明

- 本项目为个人学习与研究用途，**不构成投资建议**
- `backend/.env` 含 API 密钥，已在 `.gitignore` 中排除，切勿提交
- 账号库 `users.db` 在 `%LOCALAPPDATA%` 下，不在项目目录，不进 git
- 线上涉及用户数据，商用前请确认用户协议、隐私政策与经营资质
