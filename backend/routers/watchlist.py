# -*- coding: utf-8 -*-
"""
盘后自选筛选 API 路由

  GET  /api/watchlist          全市场盘后扫描（默认命中缓存，?refresh=true 强制重扫）
  GET  /api/watchlist/status   只读探测缓存状态（不触发扫描）

扫描一次约 40~50 秒，因此接口默认走缓存；首次调用或 refresh=true 时通过
asyncio.to_thread 放到线程池执行，避免阻塞事件循环（同时打进来的请求会被
服务内部的锁串行化，复用同一次扫描结果）。

与 market 路由一致：数据源不可用时依然返回 200，用 error 字段表达降级，
前端按「上游抖动」而不是「后端故障」渲染。
"""

import asyncio
from typing import Literal

from fastapi import APIRouter, Query

router = APIRouter(prefix="/api/watchlist", tags=["watchlist"])


@router.get("")
async def watchlist(refresh: bool = Query(False, description="true=绕过缓存强制重扫"), mode: Literal["auto", "intraday", "close"] = "auto"):
    """
    盘后自选筛选：五日内涨停 / 三日内跌超 10% / 连续两天收涨板块。

    返回结构固定包含三组清单对象（label/hint/count/items），items 可能为空数组，
    永不为 null，前端可以直接读 .items 渲染。
    """
    from services import watchlist_service

    def load():
        try:
            return watchlist_service.build_watchlist(force=refresh, mode=mode)
        except Exception as exc:  # noqa: BLE001 - 任何异常都降级成带 error 的完整结构
            return watchlist_service.degraded_payload(f"自选筛选扫描失败: {exc}")

    return await asyncio.to_thread(load)


@router.get("/status")
async def watchlist_status(mode: Literal["auto", "intraday", "close"] = "auto"):
    """
    缓存状态（不触发扫描）。

    stale=true 表示磁盘上有上一次的扫描结果，但它对应的交易日已经不是当前
    最新交易日 —— 前端可据此提示「数据为上一交易日」。
    """
    from services import watchlist_service

    try:
        return await asyncio.to_thread(watchlist_service.cache_state, mode)
    except Exception as exc:  # noqa: BLE001
        return {
            "trade_date": "",
            "cached": False,
            "generated_at": "",
            "scan": None,
            "stale": False,
            "error": f"缓存状态读取失败: {exc}",
        }


@router.get("/ai-picks")
async def ai_picks():
    """AI 精选批次（最新在前）+ 累计正确率。没有批次时 batches 为空数组。"""
    from services import ai_pick_service

    try:
        return await asyncio.to_thread(ai_pick_service.get_payload)
    except Exception as exc:  # noqa: BLE001
        return {"batches": [], "latest": None, "pending": [], "summary": None, "error": str(exc)}


@router.post("/ai-picks/run")
async def ai_picks_run():
    """
    从当前扫描产物的条件池里让 AI 选 5 只（约一次模型调用，可能几十秒）。
    池子不足 5 只 / 没配 Key / 模型失败都返回 ok=false + error，前端原样提示，
    不做本地打分兜底。
    """
    from services import ai_pick_service, watchlist_service

    def run():
        scan = watchlist_service.build_watchlist(force=False)
        return ai_pick_service.run_selection(scan)

    return await asyncio.to_thread(run)
