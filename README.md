# 股票监测 · Pre-market Operations Desk

A 股盘前决策工作台：盘前新闻聚合 + AI 综合分析 + 盘中板块监测 + 盘后自选筛选。

面向个人投资者在开盘前用最短时间浏览隔夜与盘前信息，形成当天的观察重点。

## 功能

- **盘前新闻聚合** — 顶部一键抓取财经新闻，经豆包（火山引擎 ARK）大模型综合分析与解读。抓取与 AI 研判分两段返回：新闻先落地，AI 结论随后补上，不用一起等
- **板块行情监测** — 实时板块涨跌概览（`/api/market`），支持下钻查看板块成分股
- **盘后自选筛选** — 收盘后扫描全市场（约 5600 只 + 90 个板块），产出三类信号清单（`/api/watchlist`）：
  1. 五日内出现过涨停的个股（标注 T-0 ~ T-4 与涨停日）
  2. 近三日累计跌幅超过 10% 的个股
  3. 连续两个交易日收涨的板块
- **交易日历** — 内置 A 股交易日判断（`trading_calendar.py`）

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Next.js (App Router) + TypeScript + Tailwind CSS（编辑部金融终端风格，见 `DESIGN.md`） |
| 后端 | Python 3.10 + FastAPI |
| AI | 豆包 doubao-seed-2.0-pro（可配置 reasoning 开关：结论更稳但耗时约翻倍） |
| 数据 | AkShare + 东方财富 / 腾讯行情 / 新浪行情（行情、涨停池、日 K、板块序列）+ 财经新闻源 |

## 项目结构

```
股票监测/
├── backend/                # FastAPI 后端
│   ├── main.py             # 应用入口（CORS 允许 localhost:3000）
│   ├── config.py           # 集中配置：豆包 API、超时、路径
│   ├── news_fetcher.py     # 新闻抓取
│   ├── doubao_analyzer.py  # 豆包 AI 分析
│   ├── trading_calendar.py # A 股交易日历
│   ├── routers/            # API 路由
│   │   ├── news.py         #   POST /api/news/fetch | /api/news/analyze · GET /api/news/cached
│   │   ├── market.py       #   GET /api/market/overview | /sectors | /sectors/{code}/stocks · POST /api/market/refresh
│   │   └── watchlist.py    #   GET /api/watchlist | /api/watchlist/status（盘后筛选）
│   ├── services/           # 业务逻辑：market_service / watchlist_service
│   └── models/schemas.py   # Pydantic 数据模型
├── frontend/               # Next.js 前端
│   └── src/
│       ├── app/            # 页面路由：/（盘前简报）、/watchlist（自选）、/sectors（板块监测）
│       ├── components/     # dashboard / layout 组件
│       └── hooks/          # useMarketOverview / useNewsData / useIndexData / useSectorMonitor / useWatchlist
├── launch.bat              # 一键启动前后端
├── DESIGN.md               # 视觉设计规范（配色令牌、设计语言）
└── PRODUCT.md              # 产品定位文档
```

## 快速开始

### 一键启动

双击 `launch.bat`，自动拉起后端与前端。

### 手动启动

**1. 后端**

```bash
cd backend
pip install -r requirements.txt
# 配置密钥：创建 backend/.env（勿提交到 git）
#   DOUBAO_API_KEY=你的火山引擎APIKey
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

## API 文档

后端启动后访问 FastAPI 自动文档：`http://localhost:8000/docs`

## 说明

- 本项目为个人学习与研究用途，不构成投资建议
- `backend/.env` 含 API 密钥，已在 `.gitignore` 中排除，切勿提交

---

## 线上部署

已上线：**https://stock.qmapi.xyz**（账号密码登录）

架构与运维细节见 [DEPLOY.md](./DEPLOY.md)。要点：本机跑前后端，Cloudflare 隧道对外，
开机自启 + 崩溃自愈守护。本地开发仍用 `launch.bat`，本机访问不受密码影响。
