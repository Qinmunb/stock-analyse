# -*- coding: utf-8 -*-
"""
每日股市财经新闻聚合器 - 配置文件
所有路径、API Key、超时等常量集中管理
"""

import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

# ============================================================
# 豆包 (火山引擎 ARK) API 配置
# ============================================================
DOUBAO_API_URL = os.environ.get(
    "DOUBAO_ENDPOINT",
    "https://ark.cn-beijing.volces.com/api/v3/responses",
)
DOUBAO_API_KEY = os.environ.get(
    "DOUBAO_API_KEY",
    "",
)
DOUBAO_MODEL = os.environ.get(
    "DOUBAO_MODEL",
    "doubao-seed-2-0-pro-260215",
)
# 是否允许模型"思考"（reasoning）。enabled 结论更稳、但耗时约翻倍；
# 追求速度可设为 disabled。实测同 prompt：enabled ~125s / disabled ~67s。
DOUBAO_THINKING = os.environ.get("DOUBAO_THINKING", "enabled").strip().lower()

# ============================================================
# 通用 LLM 配置（优先于上面的豆包专用项）
# ============================================================
# 换供应商只需要改这一段，业务代码不用动（见 llm_client.py）。
# 留空 LLM_PROVIDER 时自动回退到豆包，保证旧部署不受影响。
#
# 三种典型配置：
#   豆包方舟：LLM_PROVIDER=doubao   LLM_API_STYLE=responses
#             LLM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
#             LLM_MODEL=doubao-seed-2-0-pro-260215
#   workbuddy：LLM_PROVIDER=workbuddy LLM_API_STYLE=chat
#             LLM_BASE_URL=http://<反代地址>:8120/v1     ← 注意服务器上要能访问到
#             LLM_MODEL=deepseek-v4-pro
#   DeepSeek 官方：LLM_PROVIDER=deepseek LLM_API_STYLE=chat
#             LLM_BASE_URL=https://api.deepseek.com/v1
LLM_PROVIDER = os.environ.get("LLM_PROVIDER", "").strip().lower()
LLM_API_STYLE = os.environ.get("LLM_API_STYLE", "chat").strip().lower()
LLM_BASE_URL = os.environ.get("LLM_BASE_URL", "").strip()
LLM_MODEL = os.environ.get("LLM_MODEL", "").strip()
LLM_API_KEY = os.environ.get("LLM_API_KEY", "").strip()
LLM_TIMEOUT = float(os.environ.get("LLM_TIMEOUT", "240"))
LLM_THINKING = os.environ.get("LLM_THINKING", "").strip().lower()

# 没写通用配置时，用豆包的旧变量顶上 —— 老部署升级后行为不变
if not LLM_PROVIDER:
    LLM_PROVIDER = "doubao"
if not LLM_BASE_URL:
    LLM_BASE_URL = DOUBAO_API_URL.rsplit("/responses", 1)[0]
if not LLM_MODEL:
    LLM_MODEL = DOUBAO_MODEL
if not LLM_API_KEY:
    LLM_API_KEY = DOUBAO_API_KEY
if not LLM_THINKING:
    LLM_THINKING = DOUBAO_THINKING
if LLM_PROVIDER == "doubao" and not os.environ.get("LLM_API_STYLE"):
    # 方舟走的是 /responses，不是 OpenAI 兼容的 /chat/completions
    LLM_API_STYLE = "responses"

# ============================================================
# 输出路径
# ============================================================
OUTPUT_DIR = Path(
    os.environ.get(
        "STOCK_NEWS_OUTPUT_DIR",
        str(Path.home() / "Desktop" / "StockNews" / "reports"),
    )
)

# ============================================================
# 缓存目录
# ============================================================
# 所有落盘缓存的统一根目录。
# 默认仍是 home（本地开发行为不变）；部署到服务器时用 STOCK_CACHE_DIR
# 指到一个「服务账号确定可写」的目录，避免 HOME 指向不可写位置时
# 一写缓存就 PermissionError，把整个接口拖成 500。
CACHE_DIR = Path(os.environ.get("STOCK_CACHE_DIR", str(Path.home())))

# ============================================================
# 交易日历缓存
# ============================================================
TRADING_CALENDAR_CACHE = CACHE_DIR / ".stock_news_trading_dates.json"
CACHE_EXPIRE_DAYS = 7  # 缓存过期天数

# ============================================================
# 定时任务
# ============================================================
DEFAULT_TRIGGER_TIME = "08:45"  # 每日默认触发时间（集合竞价 9:15 前半小时）

# ============================================================
# 网络请求
# ============================================================
MAX_RETRIES = 3          # AkShare API 最大重试次数
BASE_BACKOFF = 1.5       # 重试退避基数（秒），指数递增: 1.5, 3.0, 6.0
REQUEST_TIMEOUT = 60     # HTTP 请求超时（秒），AkShare 首次调用较慢

# 新闻源专用（更快给出结论；仅 news_fetcher 使用，不影响上面的全局值）
# 原先复用 MAX_RETRIES=3 / REQUEST_TIMEOUT=60：一个死掉的源要 60s×3 外加
# 1.5+3 秒退避才放弃，会把整批拉取拖到 3 分钟以上。新闻是「够快才有用」的
# 场景，单源快速失败远好过长时间等待。
NEWS_MAX_RETRIES = int(os.environ.get("NEWS_MAX_RETRIES", "2"))
NEWS_REQUEST_TIMEOUT = float(os.environ.get("NEWS_REQUEST_TIMEOUT", "25"))
NEWS_BASE_BACKOFF = float(os.environ.get("NEWS_BASE_BACKOFF", "1.2"))

# 启动时后台预热新闻缓存（见 routers/news.py:prewarm）。
# 预热得到的整包新闻在 NEWS_PREWARM_TTL 秒内视为新鲜，使「第一次点击」也能
# 命中缓存；设为 0 则表示预热结果与普通抓取一样只保留 60 秒。
NEWS_PREWARM_TTL = int(os.environ.get("NEWS_PREWARM_TTL", "600"))
NEWS_PREWARM_ON_STARTUP = os.environ.get("NEWS_PREWARM_ON_STARTUP", "1").strip() not in (
    "0",
    "false",
    "False",
)
DOUBAO_TIMEOUT = 240     # 豆包 API 超时（秒）。综合分析输出很长（含 reasoning
                         # 约 1.2 万 token），实测耗时 67~140 秒。
                         # 刻意小于前端代理的 300 秒预算：模型万一变慢时，先由
                         # 这里超时并降级为「本地证据分析」，用户仍能拿到完整结论；
                         # 若后端超时更晚，请求会先被代理掐断，反而只剩原始新闻。
                         # 想要更快（约 60~70 秒）可在 .env 设 DOUBAO_THINKING=disabled。

# ============================================================
# 盘后自选筛选（watchlist_service）
# ============================================================
# 全市场扫描一次约 40~50 秒，结果按「最新交易日」定稿，因此进程内缓存只做
# 短期保鲜（防止盘中反复刷新），磁盘缓存负责跨重启复用。
WATCHLIST_CACHE = CACHE_DIR / ".stock_news_watchlist.json"
WATCHLIST_TTL = 1800        # 进程内缓存 TTL（秒）
WATCHLIST_DISK_TTL = 43200  # 磁盘缓存最长复用时长（秒，12 小时）

# AI 精选批次（含次日验证结果）落盘：正确率要跨天累计，不能随进程丢。
AI_PICKS_CACHE = CACHE_DIR / ".stock_ai_picks.json"

# 新闻包也落盘：重启后端不该让「获取新闻」退回冷抓取（冷抓约 15 秒）。
# 只复用当天的包，隔天的直接丢弃——新闻时效性以天为单位。
NEWS_CACHE = CACHE_DIR / ".stock_news_news.json"
# AI 研判结果同样落盘：一次模型调用 70~130 秒，同一份新闻快照不该分析两遍。
NEWS_ANALYSIS_CACHE = CACHE_DIR / ".stock_news_analysis.json"

# 当日行情「定稿」时刻（本地时间，"HH:MM"）：收盘 15:00 之后再留一段缓冲，
# 等涨停池/日 K 数据落地，避免 15:00 刚过就把当天当作已定稿日扫描，
# 从而拿到尚不完整的当日数据并把它当成「最新交易日」缓存一整天。
WATCHLIST_SETTLE_TIME = os.environ.get("WATCHLIST_SETTLE_TIME", "15:30")

# ============================================================
# 新闻数据量控制
# ============================================================
MAX_FLASH_NEWS = 80      # 7x24 快讯最多取条数
MAX_CLS_NEWS = 50        # 财联社电报最多取条数
MAX_MAIN_NEWS = 30       # 主要新闻最多取条数
MAX_CCTV_NEWS = 20       # 央视新闻最多取条数
MAX_NEWS_CHARS = 8000    # 发给豆包的新闻文本最大字符数（防止 token 过长）

# ============================================================
# 盘中市场数据（market_service）
# ============================================================
# 是否在 AI 分析时默认抓取全市场宽度（会多花 1~3 秒，但研判价值高）
MARKET_INCLUDE_BREADTH_DEFAULT = os.environ.get(
    "MARKET_INCLUDE_BREADTH_DEFAULT", "1"
).strip() not in ("0", "false", "False")

# 各数据源的缓存 TTL（秒），越小越实时、上游压力越大
MARKET_TTL_INDICES = 10    # 指数行情
MARKET_TTL_BOARDS = 20     # 板块排行
MARKET_TTL_MOVERS = 20     # 涨跌榜
MARKET_TTL_POOLS = 60      # 涨停/跌停/炸板情绪池
MARKET_TTL_BREADTH = 120   # 全市场宽度快照（56 页并行，成本最高）

# 东方财富 clist 接口 host（按顺序尝试，自动记住可用 host）
# push2 在部分网络会被远端重置，push2delay 返回同样结构的数据
MARKET_EASTMONEY_HOSTS = ("push2.eastmoney.com", "push2delay.eastmoney.com")

# ============================================================
# 交易日判断回退
# ============================================================
# 如果 AkShare 交易日历获取失败，则按周一到周五作为回退判断
