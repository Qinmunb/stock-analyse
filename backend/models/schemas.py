# -*- coding: utf-8 -*-
"""Pydantic models for request/response validation"""

from datetime import date as DateType
from typing import Optional
from pydantic import BaseModel, Field


# ---- News ----
class NewsItem(BaseModel):
    title: str
    content: str
    time: str
    source: str


class NewsFetchRequest(BaseModel):
    date: Optional[str] = None  # ISO date string, e.g. "2026-06-25"


class NewsFetchResponse(BaseModel):
    flash_news: list[NewsItem] = []
    economic_calendar: list[NewsItem] = []
    cls_telegraph: list[NewsItem] = []
    main_news: list[NewsItem] = []
    cctv_news: list[NewsItem] = []
    fetch_time: str = ""
    sources_attempted: int = 5
    sources_succeeded: int = 0
    total_items: int = 0


class NewsAnalyzeRequest(BaseModel):
    raw_news: dict  # 完整的 fetch_all_news 返回 dict
    # 可选：调用方已抓取的市场数据。缺省时后端自行抓取，
    # 便于「前端已拿到行情」和「直接调用后端」两种用法都不浪费请求。
    market_context: Optional[dict] = None
    # 可选：是否让后端额外抓取全市场宽度（较慢，约 1~3 秒）。
    # None 表示采用 config.MARKET_INCLUDE_BREADTH_DEFAULT。
    include_breadth: Optional[bool] = None
    # 可选：跳过结果缓存、强制重跑模型。用户主动点「刷新快照」时为 True
    # （自动预热、页面刷新这类被动调用都走缓存，省掉 70~130 秒的重复推理）。
    force: bool = False


# 分析结果是 LLM 生成的，字段灵活，用 dict 接收。
# 下列字段为「综合研判」扩展维度，缺省值保证旧前端仍可正常渲染。
class NewsAnalyzeResponse(BaseModel):
    market_sentiment: str = "无法判断"
    sentiment_reason: str = ""
    sentiment_score: int = 0
    confidence: int = 1
    comprehensive_summary: str = ""
    market_environment: Optional[dict] = None
    breadth_reading: str = ""
    capital_flow: Optional[dict] = None
    technical_position: Optional[dict] = None
    news_sector_linkage: list[dict] = []
    cross_validation: Optional[dict] = None
    sector_rotation: Optional[dict] = None
    scenarios: list[dict] = []
    risk_level: str = ""
    watchlist: list[dict] = []
    pre_market_headlines: list[dict] = []
    bullish_factors: list[dict] = []
    bearish_factors: list[dict] = []
    international_markets: Optional[dict] = None
    policy_developments: list[dict] = []
    sector_hotspots: list[dict] = []
    risk_warnings: list[str] = []
    key_focus_today: list[str] = []
    # 注意：不能用下划线开头的字段名——Pydantic v2 会把它们当作私有属性
    # 而从响应中剔除（旧版把 _fallback/_analysis_mode 写在这里，导致前端
    # 一直拿不到这两个标记）。
    is_fallback: bool = False
    analysis_mode: str = "doubao"
    # 本次分析实际使用的模型供应商（workbuddy / doubao / deepseek / glm / kimi…）。
    # 漏了这个字段，Pydantic v2 会按 response_model 把它剔掉，
    # 前端 AiAnalysisPanel 的 providerLabel 就永远只显示「外部模型」。
    llm_provider: str = ""
    provider_error: str = ""
    # 本次分析实际用到的市场数据时间与来源状态
    market_as_of: str = ""
    market_sources: list[dict] = []


# ---- Market ----
class IndexQuoteOut(BaseModel):
    code: str
    name: str
    # 行情展示字段必须区分「真实 0」与「上游没给」：前者是平盘/零成交，
    # 后者是数据缺失。用 None 表达缺失，前端才能显示为「—」而不是 0。
    price: Optional[float] = None
    prev_close: Optional[float] = None
    open: Optional[float] = None
    change: Optional[float] = None
    change_pct: Optional[float] = None
    high: Optional[float] = None
    low: Optional[float] = None
    volume: Optional[float] = None
    amount: Optional[float] = None
    turnover_rate: Optional[float] = None
    as_of: str = ""


class SectorBoard(BaseModel):
    """板块行情。资金与涨跌家数字段在降级到新浪数据源时为 None。"""

    code: str
    name: str
    board_type: str = "industry"
    change_pct: Optional[float] = None
    change: Optional[float] = None
    index_value: Optional[float] = None
    turnover: Optional[float] = None
    turnover_rate: Optional[float] = None
    market_cap: Optional[float] = None
    main_inflow: Optional[float] = None
    huge_inflow: Optional[float] = None
    huge_inflow_pct: Optional[float] = None
    up_count: Optional[int] = None
    down_count: Optional[int] = None
    flat_count: Optional[int] = None
    member_count: Optional[int] = None
    leader_name: str = ""
    leader_code: str = ""
    leader_change_pct: Optional[float] = None
    laggard_name: str = ""
    laggard_code: str = ""
    laggard_change_pct: Optional[float] = None
    as_of: str = ""
    source: str = ""
    rank: int = 0


class SectorListResponse(BaseModel):
    board_type: str = "industry"
    sort: str = "change"
    as_of: str = ""
    total: int = 0
    boards: list[SectorBoard] = []
    # 数据源是否降级（新浪只有涨跌幅/成交额/领涨股）
    degraded: bool = False
    source: str = ""
    error: str = ""


class BoardStock(BaseModel):
    code: str
    name: str
    price: Optional[float] = None
    change_pct: Optional[float] = None
    turnover_rate: Optional[float] = None
    market_cap: Optional[float] = None
    main_inflow: Optional[float] = None


class BoardStocksResponse(BaseModel):
    board_code: str
    board_name: str = ""
    as_of: str = ""
    stocks: list[BoardStock] = []
    error: str = ""


class SourceStatus(BaseModel):
    name: str
    ok: bool = False
    detail: str = ""


class MarketOverviewResponse(BaseModel):
    as_of: str = ""
    # 每个行情对象都带 source；顶层再汇总失败源和缺失字段，
    # 便于前端把“降级/缺字段”显式展示给用户。
    degraded: bool = False
    missing_fields: list[str] = []
    indices: list[IndexQuoteOut] = []
    breadth: Optional[dict] = None
    emotion: Optional[dict] = None
    top_industry_boards: list[SectorBoard] = []
    top_concept_boards: list[SectorBoard] = []
    bottom_industry_boards: list[SectorBoard] = []
    top_inflow_boards: list[SectorBoard] = []
    top_outflow_boards: list[SectorBoard] = []
    gainers: list[BoardStock] = []
    losers: list[BoardStock] = []
    sources: list[SourceStatus] = []
    error: str = ""


# ---- Stock Screening ----
class ScreenRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500, description="自然语言选股描述")


class StockResult(BaseModel):
    code: str
    name: str
    price: float = 0
    change_pct: float = 0
    pe_ratio: float = 0
    pb_ratio: float = 0
    market_cap: float = 0  # 总市值（元）


class ScreenResponse(BaseModel):
    parsed: dict = Field(default_factory=dict, description="豆包解析的结构化条件")
    board_code: Optional[str] = Field(default=None, description="板块代码（如BK0486）")
    board_type: Optional[str] = Field(default=None, description="concept 或 industry")
    stocks: list[StockResult] = []
    total_count: int = 0
    source: str = ""
    note: str = ""


# ---- Health ----
class HealthResponse(BaseModel):
    status: str = "ok"
    timestamp: str = ""
    version: str = "1.0.0"
