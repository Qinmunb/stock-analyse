# -*- coding: utf-8 -*-
"""新闻相关 API 路由"""

import asyncio
import threading
import time
from datetime import date
from fastapi import APIRouter, HTTPException

from models.schemas import (
    NewsFetchRequest,
    NewsFetchResponse,
    NewsAnalyzeRequest,
    NewsAnalyzeResponse,
)

router = APIRouter(prefix="/api/news", tags=["news"])

_FETCH_CACHE: dict[str, tuple[float, dict]] = {}
_FETCH_CACHE_LOCK = threading.Lock()
_FETCH_CACHE_TTL = 60


@router.post("/fetch", response_model=NewsFetchResponse)
async def news_fetch(request: NewsFetchRequest | None = None):
    """拉取 5 源盘前新闻"""
    from news_fetcher import fetch_all_news

    today = (
        date.fromisoformat(request.date)
        if request and request.date
        else date.today()
    )
    try:
        cache_key = today.isoformat()
        now = time.monotonic()
        with _FETCH_CACHE_LOCK:
            cached = _FETCH_CACHE.get(cache_key)
            if cached and now - cached[0] < _FETCH_CACHE_TTL:
                return cached[1]

        result = await asyncio.to_thread(fetch_all_news, today)
        with _FETCH_CACHE_LOCK:
            _FETCH_CACHE[cache_key] = (time.monotonic(), result)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"新闻拉取失败: {e}")


@router.post("/analyze", response_model=NewsAnalyzeResponse)
async def news_analyze(request: NewsAnalyzeRequest):
    """
    对已拉取的新闻做综合分析。

    除新闻外还会注入实时市场数据（指数、市场宽度、板块排行、资金流向、
    涨跌榜），由模型做新闻与市场表现的交叉验证。调用方可以自行传入
    market_context 以复用已经抓到的行情，避免重复请求。
    """
    from doubao_analyzer import analyze_news

    include_breadth = request.include_breadth
    if include_breadth is None:
        from config import MARKET_INCLUDE_BREADTH_DEFAULT

        include_breadth = MARKET_INCLUDE_BREADTH_DEFAULT

    try:
        result = await asyncio.to_thread(
            analyze_news,
            request.raw_news,
            request.market_context,
            include_breadth,
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 分析失败: {e}")
