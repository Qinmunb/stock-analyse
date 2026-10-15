# -*- coding: utf-8 -*-
"""新闻相关 API 路由"""

import asyncio
import json
import threading
import time
from datetime import date
from pathlib import Path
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
# 预热 + 手动刷新得到的整包新闻，保留更久。新闻是「同一天同一条」的东西，
# 60 秒的保鲜期意味着用户每次点「获取新闻」都要重跑一遍五个源；
# 10 分钟足够让一天里的前几次点击都命中缓存。
_FETCH_CACHE_TTL_WARM = 600
# 过期但仍在「陈旧窗口」内的旧包：直接返回 + 后台悄悄换新。
# 用户点「获取新闻」永远不该等 15 秒，除非今天真的还没抓过任何一次。
_STALE_TTL = 3 * 3600
_INFLIGHT: dict[str, float] = {}


def _cached_payload(cache_key: str):
    now = time.monotonic()
    with _FETCH_CACHE_LOCK:
        cached = _FETCH_CACHE.get(cache_key)
    if not cached:
        return None
    stamp, payload, ttl = cached[0], cached[1], cached[2] if len(cached) > 2 else _FETCH_CACHE_TTL
    if now - stamp < ttl:
        return payload
    return None


def _stale_payload(cache_key: str):
    """过期但尚未超过陈旧窗口的整包新闻；调用方应先返回它，再后台换新。

    磁盘缓存也在这里兜底：后端刚重启时内存是空的，但盘上可能有当天早些时候
    抓好的包——先上屏，再后台换新，用户完全感觉不到重启。
    """
    now = time.monotonic()
    with _FETCH_CACHE_LOCK:
        cached = _FETCH_CACHE.get(cache_key)
    if cached and now - cached[0] < _STALE_TTL:
        return cached[1]
    # 内存里没有（例如后端刚重启）就用盘上的当天包顶上，并标记为已过期，
    # 于是调用方会立刻返回它并触发后台换新。
    if cache_key.count("-") == 2:
        disk = _load_disk(date.fromisoformat(cache_key))
        if disk is not None:
            with _FETCH_CACHE_LOCK:
                _FETCH_CACHE[cache_key] = (
                    now - _FETCH_CACHE_TTL_WARM, disk, _FETCH_CACHE_TTL_WARM
                )
            return disk
    return None


# ---- AI 研判结果缓存：同一份新闻快照只分析一次 ----
_ANALYSIS_CACHE: dict[tuple[str, bool], tuple[float, dict]] = {}
_ANALYSIS_TTL = 6 * 3600


def _snapshot_key(raw_news) -> str | None:
    """给「当天的新闻」取指纹。

    刻意不把 fetch_time 算进去：后台每 5 分钟换新一次新闻包，fetch_time 一直在变，
    而内容其实大同小异——按 fetch_time 做键会让刚跑完 70 秒的研判立刻作废。
    以「交易日 + 条数」为键，等价于「今天这批新闻只分析一次」，语义上也更好理解。
    用户点「刷新快照」时走 force 分支，绕过缓存。
    """
    if not isinstance(raw_news, dict):
        return None
    stamp = str(raw_news.get("fetch_time") or "").strip()
    if not stamp:
        return None
    day = stamp.split(" ")[0] if " " in stamp else stamp[:10]
    return f"{day}|{raw_news.get('total_items')}"


def _current_snapshot_key() -> str | None:
    """用盘上/内存里的当日新闻包算出指纹，供免点击预热查询。"""
    key = date.today().isoformat()
    hit = _cached_payload(key) or _stale_payload(key)
    return _snapshot_key(hit) if hit else None


def _analysis_cache_get(snapshot: str, include_breadth: bool) -> dict | None:
    now = time.monotonic()
    with _FETCH_CACHE_LOCK:
        entry = _ANALYSIS_CACHE.get((snapshot, include_breadth))
    if entry and now - entry[0] < _ANALYSIS_TTL:
        return entry[1]
    # 内存里没有就找盘上的（后端重启后仍能免等待看到上次结论）。
    disk = _load_analysis_disk(snapshot, include_breadth)
    if disk is not None:
        with _FETCH_CACHE_LOCK:
            _ANALYSIS_CACHE[(snapshot, include_breadth)] = (now, disk)
        return disk
    return None


def _analysis_is_cacheable(result: dict) -> bool:
    """本地兜底分析不缓存：模型恢复后应该重新拿到真结论。"""
    if not isinstance(result, dict):
        return False
    if result.get("is_fallback"):
        return False
    return bool(result.get("comprehensive_summary") or result.get("market_sentiment"))


def _analysis_cache_put(snapshot: str, include_breadth: bool, result: dict) -> None:
    with _FETCH_CACHE_LOCK:
        _ANALYSIS_CACHE[(snapshot, include_breadth)] = (time.monotonic(), result)
    _save_disk(f"{snapshot}|breadth={int(include_breadth)}", result, kind="analysis")


def _refresh_in_background(cache_key: str) -> None:
    """后台重抓，不阻塞请求。已在刷新时直接返回，避免重复打源。"""
    with _FETCH_CACHE_LOCK:
        if cache_key in _INFLIGHT:
            return
        _INFLIGHT[cache_key] = time.monotonic()
    today = date.fromisoformat(cache_key) if cache_key.count("-") == 2 else date.today()

    def _run() -> None:
        try:
            result = _fetch_all(today)
            _store_payload(cache_key, result, _FETCH_CACHE_TTL_WARM)
            print(f"[news] 后台换新完成，{result.get('total_items', 0)} 条")
        except Exception as e:
            print(f"[news] 后台换新失败（继续用旧包）：{e}")
        finally:
            with _FETCH_CACHE_LOCK:
                _INFLIGHT.pop(cache_key, None)

    threading.Thread(target=_run, name="news-refresh", daemon=True).start()


def _fetch_all(today: date) -> dict:
    from news_fetcher import fetch_all_news

    return fetch_all_news(today)


def _store_payload(cache_key: str, payload: dict, ttl: int) -> None:
    with _FETCH_CACHE_LOCK:
        _FETCH_CACHE[cache_key] = (time.monotonic(), payload, ttl)
    _save_disk(cache_key, payload)


def _disk_path() -> Path:
    from config import NEWS_CACHE

    return NEWS_CACHE


def _analysis_disk_path() -> Path:
    from config import NEWS_ANALYSIS_CACHE

    return NEWS_ANALYSIS_CACHE


def _save_disk(cache_key: str, payload: dict, kind: str = "news") -> None:
    """落盘。失败一律忽略——缓存只是加速手段，不参与正确性。"""
    path = _disk_path() if kind == "news" else _analysis_disk_path()
    try:
        path.write_text(
            json.dumps({"date": cache_key, "payload": payload}, ensure_ascii=False),
            encoding="utf-8",
        )
    except Exception as e:
        print(f"[news] 落盘失败（忽略）：{e}")


def _load_disk_key(path: Path, cache_key: str) -> dict | None:
    try:
        if not path.exists():
            return None
        raw = json.loads(path.read_text(encoding="utf-8"))
        if raw.get("date") != cache_key:
            return None
        payload = raw.get("payload")
        return payload if isinstance(payload, dict) else None
    except Exception as e:
        print(f"[news] 读盘失败（忽略）：{e}")
        return None


def _load_disk(today: date) -> dict | None:
    """读取当天的磁盘新闻包。隔天的包直接丢弃，不返回陈旧新闻。"""
    return _load_disk_key(_disk_path(), today.isoformat())


def _load_analysis_disk(snapshot: str, include_breadth: bool) -> dict | None:
    """读取磁盘上的 AI 研判结果。键里带 include_breadth，避免两种口径互相覆盖。"""
    return _load_disk_key(_analysis_disk_path(), f"{snapshot}|breadth={int(include_breadth)}")


def _do_fetch(today: date, ttl: int = _FETCH_CACHE_TTL_WARM) -> dict:
    """同步抓取（供请求线程与启动预热共用）。"""
    key = today.isoformat()
    hit = _cached_payload(key)
    if hit is not None:
        return hit
    result = _fetch_all(today)
    _store_payload(key, result, ttl)
    return result


@router.get("/cached")
async def news_cached():
    """探测当日是否已有可用新闻包（不触发抓取），供首屏免点击自动上屏。"""
    key = date.today().isoformat()
    hit = _cached_payload(key) or _stale_payload(key)
    if hit is None:
        return {"cached": False, "fetch_time": "", "total_items": 0}
    fresh = _cached_payload(key) is not None
    if not fresh:
        # 陈旧包也先上屏，同时后台换新——首屏永远不等网络。
        _refresh_in_background(key)
    return {
        "cached": True,
        "fetch_time": hit.get("fetch_time", ""),
        "total_items": hit.get("total_items", 0),
    }


def _prewarm() -> None:
    """启动时后台预热，让「第一次点击获取新闻」也走缓存。"""
    try:
        today = date.today()
        if _cached_payload(today.isoformat()) is not None:
            print("[prewarm] 已有新鲜新闻缓存，跳过预热")
            return
        disk = _load_disk(today)
        if disk is not None:
            print(f"[prewarm] 复用磁盘缓存（{disk.get('total_items', 0)} 条），后台换新")
            _store_payload(today.isoformat(), disk, ttl=1)  # 标记为过期 → 触发换新
            _refresh_in_background(today.isoformat())
            return
        print("[prewarm] 开始预热新闻缓存…")
        started = time.monotonic()
        result = _do_fetch(today)
        print(
            f"[prewarm] 完成，{result.get('total_items', 0)} 条，"
            f"耗时 {time.monotonic() - started:.1f}s"
        )
    except Exception as e:  # 预热失败不影响正常请求
        print(f"[prewarm] 失败（忽略）：{e}")


def _keep_warm() -> None:
    """白天定时换新，让缓存长期有效（点「获取新闻」不再触发冷抓取）。

    只在 07:30–16:30 之间工作：盘前到收盘才是这个工具被使用的时段，
    深夜空跑外部接口既无意义也不礼貌。
    """
    from config import NEWS_PREWARM_TTL

    interval = max(180, NEWS_PREWARM_TTL // 2)
    while True:
        time.sleep(interval)
        try:
            now = time.localtime()
            minutes = now.tm_hour * 60 + now.tm_min
            if not (7 * 60 + 30 <= minutes <= 16 * 60 + 30):
                continue
            key = date.today().isoformat()
            if _cached_payload(key) is not None:
                continue
            print("[prewarm] 缓存过期，后台换新…")
            _refresh_in_background(key)
        except Exception as e:  # 保活线程绝不因为异常退出
            print(f"[prewarm] 定时换新异常（忽略）：{e}")


def start_prewarm() -> None:
    from config import NEWS_PREWARM_ON_STARTUP

    if not NEWS_PREWARM_ON_STARTUP:
        return
    threading.Thread(target=_prewarm, name="news-prewarm", daemon=True).start()
    threading.Thread(target=_keep_warm, name="news-keep-warm", daemon=True).start()


@router.post("/fetch", response_model=NewsFetchResponse)
async def news_fetch(request: NewsFetchRequest | None = None):
    """拉取 5 源盘前新闻（命中缓存时立即返回）"""
    today = (
        date.fromisoformat(request.date)
        if request and request.date
        else date.today()
    )
    try:
        key = today.isoformat()
        hit = _cached_payload(key)
        if hit is not None:
            return hit
        # 过期但还在陈旧窗口内：立刻返回旧包，后台悄悄换新。
        # 「获取新闻」是首屏入口，等 15 秒是不可接受的；晚几秒的新数据远不如立刻有内容。
        stale = _stale_payload(key)
        if stale is not None:
            _refresh_in_background(key)
            return stale
        # 并发去重：多个标签页同时点「获取新闻」时只真正抓一次
        with _FETCH_CACHE_LOCK:
            started = _INFLIGHT.get(key)
            mine = started is None
            if mine:
                _INFLIGHT[key] = time.monotonic()
        if not mine:
            for _ in range(60):  # 最多等 30 秒
                await asyncio.sleep(0.5)
                hit = _cached_payload(key)
                if hit is not None:
                    return hit
        result = await asyncio.to_thread(_do_fetch, today)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"新闻拉取失败: {e}")
    finally:
        with _FETCH_CACHE_LOCK:
            _INFLIGHT.pop(today.isoformat(), None)


@router.post("/analyze", response_model=NewsAnalyzeResponse)
async def news_analyze(request: NewsAnalyzeRequest):
    """
    对已拉取的新闻做综合分析。

    除新闻外还会注入实时市场数据（指数、市场宽度、板块排行、资金流向、
    涨跌榜），由模型做新闻与市场表现的交叉验证。调用方可以自行传入
    market_context 以复用已经抓到的行情，避免重复请求。

    同一份新闻快照（按 fetch_time + 条数识别）只分析一次：模型一次调用约
    70~130 秒，重复跑纯属浪费；页面刷新、换标签页都应直接命中缓存。
    """
    from doubao_analyzer import analyze_news

    include_breadth = request.include_breadth
    if include_breadth is None:
        from config import MARKET_INCLUDE_BREADTH_DEFAULT

        include_breadth = MARKET_INCLUDE_BREADTH_DEFAULT

    snapshot = _snapshot_key(request.raw_news)
    if snapshot is not None and not request.force:
        hit = _analysis_cache_get(snapshot, include_breadth)
        if hit is not None:
            print(f"[news] AI 研判命中缓存（{snapshot}）")
            return hit

    try:
        result = await asyncio.to_thread(
            analyze_news,
            request.raw_news,
            request.market_context,
            include_breadth,
        )
        if snapshot is not None and _analysis_is_cacheable(result):
            _analysis_cache_put(snapshot, include_breadth, result)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 分析失败: {e}")


@router.get("/analysis")
async def news_analysis_cached(include_breadth: bool = True):
    """探测当日是否已有 AI 研判结果（不触发模型调用），供首屏免点击自动上屏。"""
    snapshot = _current_snapshot_key()
    if snapshot is None:
        return {"cached": False, "analysis": None}
    hit = _analysis_cache_get(snapshot, include_breadth)
    if hit is None:
        return {"cached": False, "analysis": None}
    return {"cached": True, "analysis": hit}
