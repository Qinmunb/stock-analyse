# -*- coding: utf-8 -*-
"""
盘中市场数据 API 路由

  GET  /api/market/overview                     指数 + 宽度 + 情绪 + 板块摘要 + 涨跌榜
  GET  /api/market/sectors                      板块排行（行业/概念，按涨幅或资金排序）
  GET  /api/market/sectors/{board_code}/stocks  板块成分股
  POST /api/market/refresh                      清空缓存，强制下次拉取最新数据

所有接口在下游数据源不可用时返回 200 + 空列表 + error 字段，
避免前端把「上游抖动」误判成「后端故障」。
"""

import asyncio

from fastapi import APIRouter, Query

from models.schemas import (
    MarketOverviewResponse,
    SectorListResponse,
    BoardStocksResponse,
)

router = APIRouter(prefix="/api/market", tags=["market"])

# 展示用板块数量上限（去重后）
MAX_BOARDS = 200


@router.get("/overview", response_model=MarketOverviewResponse)
async def market_overview(include_breadth: bool = True):
    """
    盘中市场总览：指数行情、市场宽度、情绪温度、板块摘要、涨跌榜。

    include_breadth=false 可跳过全市场快照（约 1~3 秒）以加快响应。
    """
    from services import market_service

    def load():
        try:
            context = market_service.build_market_context(include_breadth=include_breadth)
        except Exception as exc:  # noqa: BLE001
            return {
                "as_of": "",
                "degraded": True,
                "missing_fields": [],
                "sources": [],
                "error": f"市场数据获取失败: {exc}",
            }
        return {
            "as_of": context.get("as_of", ""),
            "degraded": bool(context.get("degraded")),
            "missing_fields": context.get("missing_fields") or [],
            "indices": context.get("indices") or [],
            "breadth": context.get("breadth"),
            "emotion": context.get("emotion"),
            "top_industry_boards": context.get("top_industry_boards") or [],
            "top_concept_boards": context.get("top_concept_boards") or [],
            "bottom_industry_boards": context.get("bottom_industry_boards") or [],
            "top_inflow_boards": context.get("top_inflow_boards") or [],
            "top_outflow_boards": context.get("top_outflow_boards") or [],
            "gainers": context.get("gainers") or [],
            "losers": context.get("losers") or [],
            "sources": context.get("sources") or [],
            "error": "",
        }

    return await asyncio.to_thread(load)


@router.get("/sectors", response_model=SectorListResponse)
async def market_sectors(
    board_type: str = Query("industry", pattern="^(industry|concept)$"),
    sort: str = Query("change", pattern="^(change|inflow|turnover)$"),
    limit: int = Query(30, ge=1, le=MAX_BOARDS),
    offset: int = Query(0, ge=0),
):
    """板块排行。industry=行业板块，concept=概念板块。"""
    from services import market_service

    def load():
        try:
            boards = market_service.fetch_boards(board_type)
        except Exception as exc:  # noqa: BLE001
            return {
                "board_type": board_type,
                "sort": sort,
                "boards": [],
                "error": f"板块数据获取失败: {exc}",
            }

        if not boards:
            return {
                "board_type": board_type,
                "sort": sort,
                "boards": [],
                "error": "板块数据源当前不可用，请稍后重试",
            }

        ordered = market_service.sort_boards(boards, sort)
        source = ordered[0].get("source", "") if ordered else ""
        as_of = next((b.get("as_of") for b in ordered if b.get("as_of")), "")
        window = ordered[offset: offset + limit]
        return {
            "board_type": board_type,
            "sort": sort,
            "as_of": as_of,
            "total": len(ordered),
            "boards": [{**b, "rank": offset + i + 1} for i, b in enumerate(window)],
            "degraded": source == "sina",
            "source": source,
            "error": "",
        }

    return await asyncio.to_thread(load)


@router.get("/sectors/{board_code}/stocks", response_model=BoardStocksResponse)
async def market_board_stocks(board_code: str, limit: int = Query(20, ge=1, le=100)):
    """板块成分股（按涨跌幅降序）。"""
    from services import market_service

    def load():
        try:
            stocks = market_service.fetch_board_stocks(board_code, limit)
        except ValueError as exc:
            return {"board_code": board_code, "stocks": [], "error": str(exc)}
        except Exception as exc:  # noqa: BLE001
            return {"board_code": board_code, "stocks": [], "error": f"成分股获取失败: {exc}"}
        return {"board_code": board_code.upper(), "stocks": stocks, "error": ""}

    return await asyncio.to_thread(load)


@router.post("/refresh")
async def market_refresh():
    """清空服务端市场数据缓存，下一次请求重新拉取。"""
    from services import market_service

    market_service.clear_cache()
    return {"status": "ok", "message": "市场数据缓存已清空"}
