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
# 输出路径
# ============================================================
OUTPUT_DIR = Path(
    os.environ.get(
        "STOCK_NEWS_OUTPUT_DIR",
        str(Path.home() / "Desktop" / "StockNews" / "reports"),
    )
)

# ============================================================
# 交易日历缓存
# ============================================================
TRADING_CALENDAR_CACHE = Path.home() / ".stock_news_trading_dates.json"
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
DOUBAO_TIMEOUT = 240     # 豆包 API 超时（秒）。综合分析输出很长（含 reasoning
                         # 约 1.2 万 token），实测耗时 67~140 秒。
                         # 刻意小于前端代理的 300 秒预算：模型万一变慢时，先由
                         # 这里超时并降级为「本地证据分析」，用户仍能拿到完整结论；
                         # 若后端超时更晚，请求会先被代理掐断，反而只剩原始新闻。
                         # 想要更快（约 60~70 秒）可在 .env 设 DOUBAO_THINKING=disabled。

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
