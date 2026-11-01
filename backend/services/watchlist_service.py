# -*- coding: utf-8 -*-
"""
盘后自选筛选服务 (watchlist_service)

收盘后扫描全市场，产出一张「三条件同时满足」的自选清单：

  条件 A  五日内涨停        近 5 个交易日出现过涨停（东财涨停池判定）
  条件 B  三日内回调 ≤ 10%  最近 3 个交易日累计涨跌幅 ≥ -10%（强势整理，不是破位）
  条件 C  板块不破 10 日线   所属行业板块指数最近 3 个交易日收盘都在自身 10 日线上方

  三者取交集，同时满足才进入 picks。为了让「为什么只剩这些」可解释，
  扫描过程同时返回 funnel（各步剩下多少只），前端用一条收敛漏斗呈现。

另附一张参考清单 board_ref：满足条件 C 的行业板块本身（含连涨天数、离 10 日线
的距离）。它不是推荐，只是让人看清资金集中在哪些板块。

数据源（均为本机实测可用，避开已知被远端重置的域名）：

  全市场快照  新浪 Market_Center.getHQNodeData    56 页并行 ≈ 1.7s
  涨停池      东方财富 push2ex getTopicZTPool     5 个交易日并行 ≈ 1s
  个股日 K    新浪 CN_MarketData.getKLineData     仅涨停候选 ≈ 190 只 ≈ 9s
  板块指数    同花顺 行业板块指数（akshare）        90 个板块 ≈ 7~12s（含 MA10）
  板块成分    同花顺行业详情页（HTML）             90 个板块并行 ≈ 3s
  板块快照    同花顺 行业板块一览（akshare）        90 行 ≈ 0.3s（领涨股/成交额）

  日 K 之所以只扫涨停候选而不是全市场：三个条件串成 AND 之后，条件 B 只对
  条件 A 的产物取值，全市场 5575 只既慢（≈39s）又会在 120s 整体超时下丢掉
  尾部结果——实测只剩 4112/5575，直接漏判 17 只入选股。

重要实测结论（决定实现方式）：
  * push2his.eastmoney.com / push2.eastmoney.com 在本机被逐连接重置，
    因此日 K 走新浪、板块走同花顺；只有 push2ex.eastmoney.com 可用。
  * 涨停必须用「涨停池」判定，不能靠日 K 涨幅反推（20cm / ST 5cm 阈值不同，
    且日 K 不含封板信息）。
  * 个股 → 行业板块 的映射有两条路，实测取并集覆盖率 98.4%：
      ① 同花顺行业成分股页 http://q.10jqka.com.cn/thshy/detail/code/<code>/
         （HTML 解析，90 个板块 4679 只，约 3s）
      ② 涨停池自带的 hybk 字段（东财行业名，需归一化：去掉 Ⅱ/Ⅲ 后缀、
         对「互联网电」这类被截断到 4 字的名称做前缀唯一匹配）
    东财 f100 / 板块成分接口全域不可用，不能作为主路径。
  * 同花顺板块接口内部未设置 requests 超时，个别请求可能长期挂住，
    因此板块扫描走「守护线程 + 整体超时」，超时即降级为空列表，
    不会拖住进程退出或阻塞整次扫描。

设计约束：
  * 任一数据源失败只影响自身清单，其余照常返回；
  * 返回值固定包含 picks / board_ref 两个对象（items 可为空数组，不会为 null）；
  * 板块条件取不到数据的个股「不入选」而不是「放行」——这是 AND 语义；
  * 结果按「最新交易日」缓存：进程内 TTL + 磁盘 JSON（跨重启复用）；
  * 同一时刻只允许一次全量扫描，并发调用者等待并复用同一次结果。

缓存语义（明确选择）：
  * 第二个并发调用者「等待」而不是拿旧结果：它会在锁上阻塞，拿到锁后命中
    刚写入的缓存直接返回，因此不会出现两次扫描，也不会返回不一致的数据。
"""

from __future__ import annotations

import json
import queue
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable

import requests

try:  # 配置集中在 config.py，缺失时用本模块默认值，保证可独立运行
    from config import (
        WATCHLIST_CACHE,
        WATCHLIST_DISK_TTL,
        WATCHLIST_SETTLE_TIME,
        WATCHLIST_TTL,
    )
except Exception:  # noqa: BLE001
    WATCHLIST_CACHE = Path.home() / ".stock_news_watchlist.json"
    WATCHLIST_TTL = 1800
    WATCHLIST_DISK_TTL = 43200
    WATCHLIST_SETTLE_TIME = "15:30"

# 当日行情定稿时刻（"HH:MM"）；见 _is_settled / _recent_trade_dates
_SETTLE_TIME = str(WATCHLIST_SETTLE_TIME or "15:30")

try:  # 复用 market_service 已实测的基址与请求头
    from services.market_service import (
        EASTMONEY_HEADERS,
        EASTMONEY_POOL_BASE,
        EASTMONEY_POOL_UT,
        SINA_HEADERS,
    )
except Exception:  # noqa: BLE001
    EASTMONEY_POOL_BASE = "https://push2ex.eastmoney.com/"
    EASTMONEY_POOL_UT = "7eea3edcaed734bea9cbfc24409ed989"
    EASTMONEY_HEADERS = {
        "Referer": "https://quote.eastmoney.com/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    }
    SINA_HEADERS = {
        "Referer": "https://finance.sina.com.cn/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    }

# ============================================================
# 常量
# ============================================================

SINA_UNIVERSE_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeData"
)
SINA_KLINE_URL = (
    "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "CN_MarketData.getKLineData"
)

UNIVERSE_PAGE_SIZE = 100
UNIVERSE_MAX_PAGES = 60      # 实测第 56 页 73 行、第 57 页为空，留足余量
UNIVERSE_WORKERS = 12
KLINE_WORKERS = 32           # 实测 5573 只 ≈ 39s，成功率 100%
POOL_WORKERS = 5
BOARD_WORKERS = 6            # 与日 K 扫描并行，故意小于实测的 10，控制并发连接数

TIMEOUT = 12.0
KLINE_DATALEN = 8            # 需要 8 根日 K：3 日涨跌幅 + 近 3 日各自的 5 日均线
KLINE_TIMEOUT = 120.0        # 候选股日 K 扫描整体上限（实测 192 只 ≈ 9s）
POOL_TIMEOUT = 30.0
BOARD_TIMEOUT = 120.0        # 同花顺接口无内部超时，整体兜底
BOARD_LOOKBACK_DAYS = 45     # 取板块指数的回看自然日数（覆盖长假）

LIMIT_UP_LOOKBACK = 5        # 涨停回看交易日数
DROP_LOOKBACK = 3            # 涨跌幅回看交易日数（相对 3 个交易日前收盘）
DROP_LIMIT = -10.0           # 回调下限（%）：近 3 日累计跌幅不得超过 10%，即 change_3d >= -10

# 条件 C（2026-10-25 改）：个股近 3 个交易日收盘都不跌破当日 5 日均线
STOCK_MA_DAYS = 5            # 个股均线周期
STOCK_MA_HOLD_DAYS = 3       # 需要连续站上的交易日数
# 条件 D（2026-10-25 新增）：低价股口径
PRICE_CAP = 20.0             # 现价不超过 20 元

# 方案三（2026-10-28 新增）：六条件 · 周涨幅温和口径
WEEK_GAIN_CAP = 30.0         # 近 5 个交易日累计涨幅不超过 +30%
WEEK_DROP_LIMIT = -15.0      # 近 5 个交易日累计跌幅不超过 -15%，即 change_5d >= -15
WEEK_PRICE_CAP = 15.0        # 现价严格小于 15 元
WEEK_AMOUNT_MIN = 5e8        # 近日成交额 > 5 亿元；「近日」= universe 快照的最新交易日

STREAK_DAYS = 2              # 板块连续收涨天数（board_ref 展示用）

# 条件 C：板块不跌破 10 日线
BOARD_MA_DAYS = 10           # 均线周期
BOARD_HOLD_DAYS = 3          # 需要在最近 N 个交易日「都」收在均线上方才算不破
BOARD_CONS_WORKERS = 12      # 同花顺成分股页并行度（实测 90 个板块 ≈ 3s）
BOARD_CONS_TIMEOUT = 90.0    # 成分股抓取整体上限
BOARD_CONS_DETAIL = "http://q.10jqka.com.cn/thshy/detail/code/{code}/page/{page}/"
BOARD_CONS_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Referer": "http://q.10jqka.com.cn/",
}

# 概念板块默认关闭：375 个概念板块 + 分页抓取约 15~20s，属于可选增强
INCLUDE_CONCEPTS = False

SINA_UNIVERSE_NODE = "hs_a"

# 单位换算
SINA_MKTCAP_UNIT = 10000.0    # 新浪 mktcap / nmc 单位为「万元」
THS_AMOUNT_UNIT = 1e8         # 同花顺板块「总成交额」单位为「亿元」
POOL_PRICE_UNIT = 1000.0      # 涨停池 p 字段为「价格 × 1000」

# ============================================================
# 小型工具（与 market_service 保持同款语义）
# ============================================================


def _to_float(value: Any) -> float:
    """把数值或 '-' 统一成 float，失败返回 0.0。"""
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return 0.0


def _opt_float(value: Any) -> float | None:
    """保留「无数据」语义：'-' / None -> None。"""
    if value is None:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if text in ("", "-", "—", "null", "None", "nan", "NaN"):
        return None
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def _round2(value: float | None) -> float | None:
    """统一保留两位小数；None 原样透传（前端按「无数据」渲染）。"""
    if value is None:
        return None
    return round(float(value), 2)


def _num(value: float | None) -> float | None:
    """输出前兜底：NaN / Inf 一律转 None，保证是合法 JSON 数值。"""
    if value is None:
        return None
    value = float(value)
    if value != value or value in (float("inf"), float("-inf")):
        return None
    return value


def _now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _source_status(name: str, ok: bool, detail: str = "") -> dict[str, Any]:
    """与 market_service._source_status 同构，前端可复用同一套渲染。"""
    return {"name": name, "ok": bool(ok), "detail": detail}


def _parallel_map(
    items: list[Any],
    func: Callable[[Any], Any],
    workers: int,
    timeout: float,
) -> list[Any]:
    """
    用守护线程并行执行 func(item)，返回与 items 等长的结果列表。

    失败与超时都记为 None（单条失败不影响整体），调用方据此判断成败。
    这里刻意不用 ThreadPoolExecutor：同花顺的部分接口内部没有设置 requests
    超时，个别请求可能长期挂住；ThreadPoolExecutor 的非守护线程会拖住解释器
    退出，守护线程则可以在整体超时后被安全放弃。
    """
    results: list[Any] = [None] * len(items)
    if not items:
        return results

    task_queue: queue.Queue = queue.Queue()
    for index, item in enumerate(items):
        task_queue.put((index, item))

    def worker() -> None:
        while True:
            try:
                index, item = task_queue.get_nowait()
            except queue.Empty:
                return
            try:
                results[index] = func(item)
            except Exception:  # noqa: BLE001 - 单条失败按无数据降级
                results[index] = None

    threads = [
        threading.Thread(target=worker, daemon=True, name=f"watchlist-{i}")
        for i in range(min(workers, len(items)))
    ]
    for thread in threads:
        thread.start()

    deadline = time.monotonic() + timeout
    for thread in threads:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        thread.join(remaining)
    return results


# ------------------------------------------------------------
# 同花顺 tqdm 静音
# ------------------------------------------------------------

_TQDM_LOCK = threading.Lock()


class _SilentTqdm:
    """akshare 会打印 tqdm 进度条到 stderr，服务端日志不需要它。"""

    def __init__(self, iterable=None, **_kwargs):
        self._iterable = iterable if iterable is not None else []

    def __iter__(self):
        return iter(self._iterable)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def update(self, *_args, **_kwargs):
        pass

    def close(self):
        pass

    def set_description(self, *_args, **_kwargs):
        pass

    def set_postfix(self, *_args, **_kwargs):
        pass


def _silence_akshare_tqdm() -> list[str]:
    """
    把已导入 akshare 子模块里的 get_tqdm 替换为静音实现。

    这些模块用的是 `from akshare.utils.tqdm import get_tqdm`，名字在模块加载时
    就绑定到了各自命名空间，所以必须逐模块改属性，改 akshare.utils.tqdm 无效。
    """
    patched: list[str] = []
    with _TQDM_LOCK:
        for name, module in list(sys.modules.items()):
            if not name.startswith("akshare") or module is None:
                continue
            if getattr(module, "get_tqdm", None) is None:
                continue
            module.get_tqdm = lambda enable=True: _SilentTqdm  # noqa: ARG005
            patched.append(name)
    return patched


# ============================================================
# 交易日
# ============================================================


def _settle_moment() -> datetime:
    """
    当日行情的「定稿时刻」（本地时间）。

    默认 15:30：收盘 15:00 后再留半小时缓冲，等涨停池 / 日 K 落地。
    解析失败时退回 15:30，绝不抛异常打断扫描。
    """
    try:
        hour, minute = _SETTLE_TIME.split(":")
        now = datetime.now()
        return now.replace(hour=int(hour), minute=int(minute), second=0, microsecond=0)
    except Exception:  # noqa: BLE001 - 配置写错时用默认值
        now = datetime.now()
        return now.replace(hour=15, minute=30, second=0, microsecond=0)


def _is_settled(day: str) -> bool:
    """
    该交易日是否已「收盘定稿」。

    关键：跨零点后 `date.today()` 会跳到次日，但前一日才是真正已定稿的交易日。
    例如 2026-10-15 00:11 发起扫描时，今天（10-15）尚未开盘，
    最新已定稿交易日应当是 10-14 —— 否则会拿到空/半截的当日数据，
    并把它当成「最新交易日」缓存一整天。
    """
    try:
        target = date.fromisoformat(day)
    except Exception:  # noqa: BLE001 - 日历里出现脏数据时视为未定稿
        return False
    today = date.today()
    if target < today:
        return True
    if target > today:
        return False
    return datetime.now() >= _settle_moment()


def _recent_trade_dates(count: int) -> list[str]:
    """
    最近 count 个「已收盘定稿」交易日（ISO 字符串，升序）。

    窗口的最后一个元素就是当前最新交易日（即 trade_date 本身），
    因此 limit_up_dates = _recent_trade_dates(5) 表示「近 5 个交易日，含最新交易日」。

    优先用 trading_calendar 的节假日日历（含国庆等长假），
    日历不可用时回退为「跳过周末」的近似值。
    """
    try:
        from trading_calendar import load_trading_dates

        dates = load_trading_dates()
        if dates:
            past = sorted(d for d in dates if _is_settled(d))
            if past:
                return past[-count:]
    except Exception as exc:  # noqa: BLE001 - 日历失败不应阻断扫描
        print(f"  [Watchlist] 交易日历不可用，回退按周末推算: {exc}")

    fallback: list[str] = []
    cursor = date.today()
    if not _is_settled(cursor.isoformat()):
        # 今天还没定稿：回退序列从昨天开始，避免把未收盘的当天算进去
        cursor -= timedelta(days=1)
    while len(fallback) < count:
        if cursor.weekday() < 5:
            fallback.append(cursor.isoformat())
        cursor -= timedelta(days=1)
    return sorted(fallback)


def _latest_trade_date() -> str:
    """最新「已定稿」交易日：trade_date 字段与磁盘缓存键都由它决定。"""
    dates = _recent_trade_dates(1)
    return dates[-1] if dates else date.today().isoformat()


# ============================================================
# 数据源 1：全市场快照（新浪）
# ============================================================


def _universe_page(page: int) -> list[dict[str, Any]]:
    """拉取一页全市场快照；失败重试一次后返回空列表。"""
    params = {
        "page": page,
        "num": UNIVERSE_PAGE_SIZE,
        "sort": "symbol",
        "asc": 1,
        "node": SINA_UNIVERSE_NODE,
    }
    for _ in range(2):
        try:
            resp = requests.get(SINA_UNIVERSE_URL, params=params, headers=SINA_HEADERS, timeout=TIMEOUT)
            resp.raise_for_status()
            rows = resp.json()
            return rows if isinstance(rows, list) else []
        except Exception:  # noqa: BLE001 - 单页失败不影响其他页
            continue
    return []


def _fetch_universe() -> dict[str, dict[str, Any]]:
    """
    全市场 A 股快照，返回 {code: {...}}。

    实测：56 页并行 ≈ 1.7s，共 5573 只（含京市/科创/创业板）。
    遇到空页即认为已到末页（第 57 页实测为空）。
    """
    pages = list(range(1, UNIVERSE_MAX_PAGES + 1))
    with ThreadPoolExecutor(max_workers=UNIVERSE_WORKERS, thread_name_prefix="wl-uni") as pool:
        page_results = list(pool.map(_universe_page, pages))

    universe: dict[str, dict[str, Any]] = {}
    for rows in page_results:
        if not rows:
            continue
        for row in rows:
            code = str(row.get("code") or "").strip()
            if not code:
                continue
            market_cap = _opt_float(row.get("mktcap"))
            universe[code] = {
                "code": code,
                "symbol": str(row.get("symbol") or "").strip(),
                "name": str(row.get("name") or "").strip(),
                "price": _opt_float(row.get("trade")),
                "change_pct": _opt_float(row.get("changepercent")),
                "turnover_rate": _opt_float(row.get("turnoverratio")),
                "market_cap": _num(market_cap * SINA_MKTCAP_UNIT) if market_cap is not None else None,
                # 新浪 hs_a 列表的 amount 单位为「元」，对应快照的最新交易日（方案三条件⑥的「近日」）
                "amount": _num(_opt_float(row.get("amount"))),
            }
    return universe


# ============================================================
# 数据源 2：涨停池（东方财富 push2ex）
# ============================================================


def _fetch_limit_up_pool(trade_date: str) -> list[dict[str, Any]]:
    """
    拉取某个交易日的涨停池（含连板数 lbc、换手 hs、行业 hybk）。

    trade_date 为 ISO 字符串；失败返回空列表。
    """
    compact = trade_date.replace("-", "")
    params = {
        "ut": EASTMONEY_POOL_UT,
        "dpt": "wz.ztzt",
        "Pageindex": 0,
        "pagesize": 300,
        "sort": "fbt:asc",
        "date": compact,
    }
    try:
        resp = requests.get(
            EASTMONEY_POOL_BASE + "getTopicZTPool",
            params=params,
            headers=EASTMONEY_HEADERS,
            timeout=TIMEOUT,
        )
        resp.raise_for_status()
        payload = resp.json()
    except Exception as exc:  # noqa: BLE001 - 单日失败不影响其他日
        print(f"  [Watchlist] 涨停池 {trade_date} 拉取失败: {exc}")
        return []

    data = payload.get("data") or {}
    pool = data.get("pool") or []
    if not isinstance(pool, list):
        return []

    rows: list[dict[str, Any]] = []
    for item in pool:
        code = str(item.get("c") or "").strip()
        if not code:
            continue
        rows.append(
            {
                "code": code,
                "name": str(item.get("n") or "").strip(),
                "date": trade_date,
                "change_pct": _opt_float(item.get("zdp")),
                "streak": int(_to_float(item.get("lbc")) or 1),
                "turnover_rate": _opt_float(item.get("hs")),
                "price": _num(_to_float(item.get("p")) / POOL_PRICE_UNIT)
                if _opt_float(item.get("p")) is not None
                else None,
                # 东财行业名（可能带 Ⅱ 后缀或被截断到 4 字），用于补齐板块映射
                "hybk": str(item.get("hybk") or "").strip(),
            }
        )
    return rows


def _fetch_limit_up_pools(trade_dates: list[str]) -> dict[str, list[dict[str, Any]]]:
    """并行拉取多个交易日的涨停池，返回 {trade_date: [rows]}（含失败的空列表）。"""
    rows_by_date = _parallel_map(trade_dates, _fetch_limit_up_pool, POOL_WORKERS, POOL_TIMEOUT)
    return {
        trade_date: (rows or [])
        for trade_date, rows in zip(trade_dates, rows_by_date)
    }


# ============================================================
# 数据源 3：个股日 K（新浪）
# ============================================================


def _fetch_kline_stats(symbol: str) -> dict[str, Any] | None:
    """
    拉取单只个股最近 6 根日 K，计算区间涨跌幅。

    区间口径：以「当日收盘 / N 个交易日前收盘 - 1」为准。
      3 日跌幅 = closes[-1]/closes[-4]-1
      5 日跌幅 = closes[-1]/closes[-6]-1
    实测参考：600519 在 2026-10-12/13/14 收盘 1288.00/1274.89/1286.00，
    对应 3 日 = 1286.00/1288.00-1 = +1.82%；688110 同期 104.38 -> 61.17
    = -41.40%，与公开行情一致，说明这里必须用 closes[-4] 而不是 closes[-3]。
    """
    if not symbol:
        return None
    url = f"{SINA_KLINE_URL}?symbol={symbol}&scale=240&ma=no&datalen={KLINE_DATALEN}"
    try:
        resp = requests.get(url, headers=SINA_HEADERS, timeout=TIMEOUT)
        resp.raise_for_status()
        bars = resp.json()
    except Exception:  # noqa: BLE001 - 单只失败按无数据处理
        return None
    if not isinstance(bars, list) or len(bars) < 4:
        return None

    closes: list[float] = []
    for bar in bars:
        value = _opt_float(bar.get("close") if isinstance(bar, dict) else None)
        if value is None:
            continue
        closes.append(value)
    if len(closes) < 4 or not closes[3]:
        return None

    change_3d = (closes[-1] / closes[-4] - 1.0) * 100.0
    change_5d = (closes[-1] / closes[-6] - 1.0) * 100.0 if len(closes) >= 6 and closes[-6] else None

    # 条件 C（2026-10-25）：最近 3 个交易日的收盘价都 ≥ 各自当日的 5 日均线。
    # MA5 从第 5 根起才有，近 3 日各自的 MA5 共需 7 根；不足时置 None，
    # 调用方按「缺数据不入选」处理。
    ma5_hold_3d: bool | None = None
    if len(closes) >= STOCK_MA_DAYS + STOCK_MA_HOLD_DAYS - 1:
        window = STOCK_MA_DAYS
        ma5_series = [
            sum(closes[i - window + 1 : i + 1]) / window
            for i in range(len(closes) - 1, len(closes) - 1 - STOCK_MA_HOLD_DAYS, -1)
        ]
        recent_closes = closes[len(closes) - 1 : len(closes) - 1 - STOCK_MA_HOLD_DAYS : -1]
        ma5_hold_3d = all(c >= m for c, m in zip(recent_closes, ma5_series))

    return {
        "change_3d": _round2(change_3d),
        "change_5d": _round2(change_5d),
        "close": _round2(closes[-1]),
        "ma5_hold_3d": ma5_hold_3d,
    }


def _fetch_klines(universe: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """日 K 扫描，返回 {code: {change_3d, change_5d, close}}。

    只对传入的 universe 取数，因此要把真正需要日 K 的股票传进来——
    当前只有「五日内涨停」的候选会用到 change_3d（条件 B），
    全市场 5575 只扫一遍既慢又会在 120s 超时下丢结果。
    """
    symbols = [row["symbol"] for row in universe.values() if row.get("symbol")]
    stats = _parallel_map(symbols, _fetch_kline_stats, KLINE_WORKERS, KLINE_TIMEOUT)
    code_by_symbol = {
        row["symbol"]: code for code, row in universe.items() if row.get("symbol")
    }
    out: dict[str, dict[str, Any]] = {}
    for symbol, stat in zip(symbols, stats):
        if stat is None:
            continue
        code = code_by_symbol.get(symbol)
        if code:
            out[code] = stat
    return out


# ============================================================
# 数据源 4：行业板块（同花顺 / akshare）
# ================================================------------


def _pick_column(frame, keywords: tuple[str, ...], default: str | None = None) -> str | None:
    """按关键词在 DataFrame 列名里找一列，找不到用 default。"""
    for column in frame.columns:
        text = str(column)
        if any(keyword in text for keyword in keywords):
            return column
    return default


def _fetch_board_names(concept: bool = False) -> list[tuple[str, str]]:
    """板块 (name, code) 列表；行业 90 个，概念 375 个。"""
    try:
        import akshare as ak

        _silence_akshare_tqdm()
        if concept:
            frame = ak.stock_board_concept_name_ths()
        else:
            frame = ak.stock_board_industry_name_ths()
        name_col = _pick_column(frame, ("name", "名称"), frame.columns[0])
        code_col = _pick_column(frame, ("code", "代码"), frame.columns[1])
        return [
            (str(row[name_col]).strip(), str(row[code_col]).strip())
            for _, row in frame.iterrows()
            if str(row[name_col]).strip()
        ]
    except Exception as exc:  # noqa: BLE001 - 板块源失败只影响第三张清单
        print(f"  [Watchlist] 板块名称获取失败: {exc}")
        return []


def _fetch_board_summary(concept: bool = False) -> dict[str, dict[str, Any]]:
    """
    板块当日快照：领涨股、总成交额、涨跌幅。

    实测 90 个行业板块 ≈ 0.23s，是本模块最便宜的板块数据源。
    """
    try:
        import akshare as ak

        _silence_akshare_tqdm()
        frame = (
            ak.stock_board_concept_summary_ths()
            if concept and hasattr(ak, "stock_board_concept_summary_ths")
            else ak.stock_board_industry_summary_ths()
        )
        name_col = _pick_column(frame, ("板块", "名称"), frame.columns[1])
        change_col = _pick_column(frame, ("涨跌幅",))
        amount_col = _pick_column(frame, ("总成交额",))
        leader_col = _pick_column(frame, ("领涨股-", "领涨股"))
        summary: dict[str, dict[str, Any]] = {}
        for _, row in frame.iterrows():
            name = str(row.get(name_col, "")).strip()
            if not name:
                continue
            amount = _opt_float(row.get(amount_col)) if amount_col else None
            summary[name] = {
                "leader_name": str(row.get(leader_col, "")).strip() if leader_col else "",
                "turnover": _num(amount * THS_AMOUNT_UNIT) if amount is not None else None,
                "change_pct": _round2(_opt_float(row.get(change_col))) if change_col else None,
            }
        return summary
    except Exception as exc:  # noqa: BLE001
        print(f"  [Watchlist] 板块快照获取失败: {exc}")
        return {}


def _ma_series(closes: list[float], window: int) -> list[float | None]:
    """滚动均线序列；不足 window 根的位置为 None。"""
    out: list[float | None] = []
    running = 0.0
    for index, value in enumerate(closes):
        running += value
        if index >= window:
            running -= closes[index - window]
        out.append(running / window if index >= window - 1 else None)
    return out


def _fetch_board_history(item: tuple[str, str], start_date: str, end_date: str) -> dict[str, Any] | None:
    """
    单个板块的区间日线，返回涨跌、连涨天数与「10 日线站位」。

    条件 C 的判定口径（与个股口径一致，都是收盘价对均线）：
      对最近 BOARD_HOLD_DAYS 个交易日逐日计算 MA10（含当日在内往前 10 根），
      要求每一天的收盘价都 ≥ 当天的 MA10，才算「近期不跌破 10 日线」。

      用「逐日滚动」而不是「拿最新价跟一条固定的 MA10 比」是有意的：
      后者在下跌趋势里会因为均线自身下移而虚假通过，看不出中途破位。
    """
    name, code = item
    try:
        import akshare as ak

        frame = ak.stock_board_industry_index_ths(
            symbol=name, start_date=start_date, end_date=end_date
        )
        close_col = _pick_column(frame, ("收盘价", "收盘"), frame.columns[4])
        closes: list[float] = []
        for _, row in frame.iterrows():
            value = _opt_float(row.get(close_col))
            if value is not None and value > 0:
                closes.append(value)
        if len(closes) < STREAK_DAYS + 1:
            return None
        changes = [
            (closes[i] / closes[i - 1] - 1.0) * 100.0
            for i in range(1, len(closes))
            if closes[i - 1]
        ]
        if not changes:
            return None
        up_streak = 0
        for value in reversed(changes):
            if value > 0:
                up_streak += 1
            else:
                break

        # ---- 10 日线站位 ----
        need = BOARD_MA_DAYS + BOARD_HOLD_DAYS - 1
        ma10: float | None = None
        gap_pct: float | None = None
        hold_days = 0
        above: bool | None = None
        if len(closes) >= need:
            mas = _ma_series(closes, BOARD_MA_DAYS)
            for index in range(len(closes) - 1, BOARD_MA_DAYS - 2, -1):
                line = mas[index]
                if line is None or line <= 0:
                    break
                if closes[index] >= line:
                    hold_days += 1
                else:
                    break
            last_line = mas[-1]
            if last_line and last_line > 0:
                ma10 = _round2(last_line)
                gap_pct = _round2((closes[-1] / last_line - 1.0) * 100.0)
            above = hold_days >= BOARD_HOLD_DAYS
        return {
            "name": name,
            "code": code,
            "change_1d": _round2(changes[-1]),
            "change_2d": _round2(changes[-2]) if len(changes) >= 2 else None,
            "streak": up_streak,
            "close": _round2(closes[-1]),
            "ma10": ma10,
            "gap_pct": gap_pct,
            "hold_days": hold_days,
            "above_ma10": above,
            # 完整收盘序列的尾部：把「今天」并进来重算 MA10 需要它。
            # 只留够算一条均线的长度，避免整个 index 膨胀。
            "recent_closes": [round(v, 4) for v in closes[-(BOARD_MA_DAYS - 1) :]],
        }
    except Exception:  # noqa: BLE001 - 单个板块失败不影响其他板块
        return None


def _fetch_streak_boards(trade_date: str, concept: bool = False) -> dict[str, Any]:
    """
    连续收涨板块扫描，返回 {boards: [...], scanned: N, ok: bool}。

    判定：板块指数最近两个交易日都收涨（涨跌幅 > 0）。
    """
    boards = _fetch_board_names(concept=concept)
    if not boards:
        return {"boards": [], "scanned": 0, "ok": False}

    end_date = trade_date.replace("-", "")
    start = datetime.strptime(trade_date, "%Y-%m-%d") - timedelta(days=BOARD_LOOKBACK_DAYS)
    start_date = start.strftime("%Y%m%d")

    histories = _parallel_map(
        boards,
        lambda item: _fetch_board_history(item, start_date, end_date),
        BOARD_WORKERS,
        BOARD_TIMEOUT,
    )
    summary = _fetch_board_summary(concept=concept)
    for index, history in enumerate(histories):
        if history:
            snap = summary.get(history["name"]) or {}
            history["leader_name"] = snap.get("leader_name") or ""
            history["turnover"] = snap.get("turnover")
            # 当日实时涨跌幅（板块快照给的，含盘中）。
            # 板块指数的日线只到上一个交易日收盘，光看日线看不出今天在跌 ——
            # 这就是「个股当日 -4.47%、板块站位却 +1.65%」的根源。
            history["live_change_pct"] = snap.get("change_pct")

    # ---- 把「今天」并进站位计算 ----
    #
    # 日线到昨天为止，所以上面算出的 gap_pct / hold_days 都是「昨日收盘」的口径。
    # 盘中拿它跟个股的实时涨跌并排显示，会出现「个股 -4.47%、板块 +1.65%」这种
    # 自相矛盾的一行 —— 板块今天其实在跌，只是日线里还没有今天这根。
    #
    # 做法：昨收 × (1 + 当日实时%) 推出今日价，再和前 9 个收盘拼成 10 根，
    # 算出「今日 MA10」，得到 live_gap_pct。这比拿昨日 MA10 硬比准确：
    # 昨日 MA10 里含着 10 天前那根，今天这根一旦并进去，最老的那根要被挤掉。
    for history in histories:
        if not history:
            continue
        live_pct = history.get("live_change_pct")
        prev_close = history.get("close")
        recent = history.get("recent_closes") or []
        if live_pct is None or prev_close is None or prev_close <= 0 or not recent:
            history["live_gap_pct"] = None
            history["live_hold_days"] = None
            history["above_ma10_live"] = None
            continue
        live_close = prev_close * (1.0 + live_pct / 100.0)
        # recent 是最近 9 个收盘（含昨日），并进今日价正好 10 根
        window = list(recent) + [live_close]
        window = window[-BOARD_MA_DAYS:]
        ma_today = sum(window) / len(window) if window else None
        history["live_close"] = _round2(live_close)
        if not ma_today or ma_today <= 0:
            history["live_gap_pct"] = None
            history["live_hold_days"] = None
            history["above_ma10_live"] = None
            continue
        history["live_ma10"] = _round2(ma_today)
        history["live_gap_pct"] = _round2((live_close / ma_today - 1.0) * 100.0)
        above_today = live_close >= ma_today
        # 今天也站在均线上，就在「昨天为止的连续天数」上 +1；掉下去就归零。
        history["live_hold_days"] = (history.get("hold_days") or 0) + 1 if above_today else 0
        # 条件 C 的实时口径：到昨天为止已连续站上 N 天，且今天没掉下去。
        history["above_ma10_live"] = bool(history.get("above_ma10") and above_today)

    above = [h for h in histories if h and h.get("above_ma10")]
    streaks: list[dict[str, Any]] = []
    for history in above:
        change_1d = history["change_1d"]
        change_2d = history["change_2d"]
        change_sum = (
            _round2((change_1d or 0.0) + (change_2d or 0.0))
            if change_1d is not None and change_2d is not None
            else None
        )
        live = history.get("live_change_pct")
        streaks.append(
            {
                "code": history["code"],
                "name": history["name"],
                "board_type": "concept" if concept else "industry",
                # change_pct 复用为「两日累计涨幅」，与前端契约中的合并口径一致
                "change_pct": change_sum,
                "change_1d": change_1d,
                "change_2d": change_2d,
                "streak": history.get("streak") or 0,
                "close": history.get("close"),
                "ma10": history.get("ma10"),
                "gap_pct": history.get("gap_pct"),
                # 当日实时涨跌与「把今天算进去之后」的站位，前端优先展示这两个
                "live_change_pct": live,
                "live_gap_pct": history.get("live_gap_pct"),
                "live_hold_days": history.get("live_hold_days"),
                "hold_days": history.get("hold_days") or 0,
                "leader_name": history.get("leader_name") or "",
                "turnover": history.get("turnover"),
                # 兼容旧契约字段名
                "change_last": change_1d,
                "change_prev": change_2d,
                "change_sum": change_sum,
            }
        )

    # 站位最强的排前面：先看离 10 日线的距离（有实时数据就用实时的），再看两日累计涨幅
    streaks.sort(
        key=lambda row: (
            row["live_gap_pct"] is None and row["gap_pct"] is None,
            -((row["live_gap_pct"] if row["live_gap_pct"] is not None else row["gap_pct"]) or 0.0),
            -(row["change_sum"] or 0.0),
            row["code"],
        )
    )
    return {
        "boards": streaks,
        "scanned": sum(1 for history in histories if history),
        "ok": bool(histories and any(histories)),
        # 板块名 -> 板块指数及其 10 日线站位，供个股条件 C 判定使用。
        # 只要算出了 above_ma10（True 或 False）就入索引：站在均线下方的板块
        # 必须也在索引里，否则「板块破位」和「板块数据缺失」会被混为一谈。
        "index": {
            h["name"]: h
            for h in histories
            if h and h.get("above_ma10") is not None
        },
        # 原始的 (板块名, 板块代码) 列表，供成分股抓取复用，避免二次请求
        "all": boards,
    }


# ============================================================
# 数据源 5：个股 -> 行业板块 映射
# ============================================================


def _normalize_board_name(raw: str, known: dict[str, str]) -> str | None:
    """
    把东财涨停池里的 hybk 行业名归一化到同花顺的 90 个行业板块名。

    需要处理三种脏数据（实测自 2026-10 的涨停池）：
      1. 完全同名                       -> 直接命中（半导体 / 证券 / 元件）
      2. 带 Ⅱ / Ⅲ 后缀                 -> 去掉后缀（白酒Ⅱ -> 白酒、证券Ⅱ -> 证券）
      3. 被截断到 4 字                  -> 前缀唯一匹配（互联网电 -> 互联网电商、
                                          房地产开 -> 房地产、汽车零部 -> 汽车零部件）
    匹配不唯一的一律放弃，宁可让这只股票不入选，也不赌一个错误的板块。
    """
    text = (raw or "").strip()
    if not text:
        return None
    if text in known:
        return text
    for suffix in ("Ⅱ", "Ⅲ", "II", "III"):
        if text.endswith(suffix):
            stripped = text[: -len(suffix)].strip()
            if stripped in known:
                return stripped
            text_used = stripped
            break
    else:
        text_used = text

    # 前缀唯一匹配：逐步放宽到 3 字，任一步命中唯一候选即返回
    for width in (len(text_used), 4, 3):
        prefix = text_used[:width]
        if len(prefix) < 2:
            continue
        hits = [name for name in known if name.startswith(prefix)]
        if len(hits) == 1:
            return hits[0]
    return None


def _scrape_board_members(item: tuple[str, str]) -> tuple[str, list[str]]:
    """抓单个同花顺行业板块的成分股代码（HTML 分页解析）。"""
    name, code = item
    pattern = re.compile(r"stockpage\.10jqka\.com\.cn/(\d{6})")
    found: list[str] = []
    for page in range(1, 20):  # 实测最大板块 130 只 -> 7 页，20 页足够
        try:
            resp = requests.get(
                BOARD_CONS_DETAIL.format(code=code, page=page),
                headers=BOARD_CONS_HEADERS,
                timeout=TIMEOUT,
            )
            resp.raise_for_status()
        except Exception:  # noqa: BLE001 - 单页失败即停止该板块
            break
        codes = pattern.findall(resp.text)
        if not codes:
            break
        found.extend(codes)
        if len(codes) < 20:  # 最后一页
            break
    return name, sorted(set(found))


def _fetch_stock_boards(
    boards: list[tuple[str, str]],
    pools: dict[str, list[dict[str, Any]]],
    known: dict[str, str],
) -> tuple[dict[str, str], int]:
    """
    构建 个股代码 -> 行业板块名 的映射，返回 (mapping, 成分股条数)。

    两条路取并集，实测覆盖率 98.4%（193 只近期涨停股里 190 只有板块）：
      路 1  同花顺成分股页（主路径，90 个板块一次并行抓完）
      路 2  涨停池 hybk 字段（兜底，补上成分页漏掉的股票）
    """
    results = _parallel_map(
        boards, _scrape_board_members, BOARD_CONS_WORKERS, BOARD_CONS_TIMEOUT
    )
    mapping: dict[str, str] = {}
    total = 0
    for name, codes in results:
        if not codes:
            continue
        total += len(codes)
        for code in codes:
            mapping.setdefault(code, name)

    # 兜底：涨停池自带的 hybk
    recovered = 0
    for rows in pools.values():
        for row in rows:
            code = row.get("code")
            if not code or code in mapping:
                continue
            board = _normalize_board_name(row.get("hybk") or "", known)
            if board:
                mapping[code] = board
                recovered += 1
    if recovered:
        print(f"  [Watchlist] 板块映射：成分页 {total} 条 + hybk 兜底补 {recovered} 只")
    return mapping, total


# ============================================================
# 缓存
# ============================================================

_CACHE_LOCK = threading.Lock()          # 保护内存缓存 + 磁盘缓存的读写
_SCAN_LOCK = threading.Lock()           # 保证同一时刻只有一次全量扫描
# from_disk 记录「这一份内存缓存是不是开机后从磁盘恢复来的」：
# 磁盘恢复的数据在后续内存命中时依然应该报 from_disk=True，
# 否则第二个并发调用者会把「读盘得到的旧数据」误报成「本进程刚扫出来的」。
_MEM_CACHE: dict[str, Any] = {
    "trade_date": None,
    "at": 0.0,
    "payload": None,
    "from_disk": False,
}
_LAST_SCAN: dict[str, Any] = {"payload": None}


def _disk_cache_path() -> Path:
    return Path(WATCHLIST_CACHE)


def _load_disk_cache(trade_date: str) -> dict[str, Any] | None:
    """读取磁盘缓存；仅当 trade_date 一致且未过期时复用。"""
    path = _disk_cache_path()
    try:
        if not path.exists():
            return None
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            return None
        if str(payload.get("trade_date") or "") != trade_date:
            return None
        saved_at = _opt_float(payload.get("saved_at_epoch"))
        if saved_at is not None and time.time() - saved_at > WATCHLIST_DISK_TTL:
            return None
        result = payload.get("payload")
        return result if isinstance(result, dict) else None
    except Exception as exc:  # noqa: BLE001 - 缓存损坏按无缓存处理
        print(f"  [Watchlist] 磁盘缓存读取失败: {exc}")
        return None


def _save_disk_cache(trade_date: str, payload: dict[str, Any]) -> None:
    """写盘失败不影响本次返回。"""
    path = _disk_cache_path()
    try:
        path.write_text(
            json.dumps(
                {
                    "trade_date": trade_date,
                    "saved_at": _now_str(),
                    "saved_at_epoch": time.time(),
                    "payload": payload,
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    except Exception as exc:  # noqa: BLE001
        print(f"  [Watchlist] 磁盘缓存写入失败: {exc}")


def clear_cache() -> None:
    """清空内存缓存（测试或手动刷新时使用）。"""
    with _CACHE_LOCK:
        _MEM_CACHE.update(
            {"trade_date": None, "at": 0.0, "payload": None, "from_disk": False}
        )


def cache_state() -> dict[str, Any]:
    """
    只读探测缓存状态，不触发扫描（供 /api/watchlist/status 使用）。

    stale=True 表示磁盘上有缓存，但它的 trade_date 不是当前最新交易日。
    """
    trade_date = _latest_trade_date()
    with _CACHE_LOCK:
        mem = _MEM_CACHE.get("payload")
        if mem is not None and _MEM_CACHE.get("trade_date") == trade_date:
            return {
                "trade_date": trade_date,
                "cached": True,
                "generated_at": mem.get("generated_at", ""),
                "scan": mem.get("scan"),
                "stale": False,
            }
        disk = _load_disk_cache(trade_date)
        if disk is not None:
            return {
                "trade_date": trade_date,
                "cached": True,
                "generated_at": disk.get("generated_at", ""),
                "scan": disk.get("scan"),
                "stale": False,
            }

    stale_at = ""
    stale_date = ""
    try:
        path = _disk_cache_path()
        if path.exists():
            payload = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(payload, dict) and payload.get("payload"):
                stale_date = str(payload.get("trade_date") or "")
                stale_at = str((payload.get("payload") or {}).get("generated_at") or "")
    except Exception:  # noqa: BLE001
        pass

    return {
        "trade_date": trade_date,
        "cached": False,
        "generated_at": stale_at,
        "scan": None,
        "stale": bool(stale_date and stale_date != trade_date),
    }


# ============================================================
# 结果组装
# ============================================================


def _empty_groups() -> dict[str, Any]:
    """清单空壳：前端直接读 .items，因此永不为 null。"""
    return {
        "picks": {
            "label": "三条件 · 板块口径",
            "hint": "五日内涨停 · 三日内回调不超过 10% · 所属板块不破 10 日线（截至昨收）",
            "count": 0,
            "items": [],
        },
        "picks_live_broken": {
            "label": "板块盘中已破位",
            "hint": "入选时板块站在 10 日线上方，但按当日实时涨跌已经跌到均线之下",
            "count": 0,
            "items": [],
        },
        "picks_ma5": {
            "label": "四条件 · 均线低价口径",
            "hint": "五日内涨停 · 三日内回调 ≤10% · 近 3 日不破 5 日线 · 现价 ≤20 元",
            "count": 0,
            "items": [],
        },
        "picks_week": {
            "label": "六条件 · 周涨幅温和口径",
            "hint": (
                "五日内涨停 · 近一周累计涨幅不超过 +30% · 近一周累计跌幅不超过 15% · "
                "所属板块在 10 日线上方 · 现价 <15 元 · 近日成交额 >5 亿元"
            ),
            "count": 0,
            "items": [],
        },
        "board_ref": {
            "label": "板块参考",
            "hint": "近期不破 10 日线的行业板块，按离 10 日线的距离排序",
            "count": 0,
            "items": [],
        },
    }


def _empty_funnel() -> dict[str, Any]:
    """三套筛选的收敛漏斗：每一步剩下多少只，让筛选结果可解释。"""
    return {
        # 方案一（原有三条件，板块口径）
        "universe": 0,        # 全市场样本
        "limit_up": 0,        # ① 五日内涨停
        "pullback": 0,        # ② 再叠加「三日内回调 ≤ 10%」
        "board_hold": 0,      # ③ 再叠加「板块不破 10 日线」（截至昨收口径）= 最终
        "no_board": 0,        # 因板块映射缺失/板块数据缺失而未入选的数量
        # 截至昨收符合条件、但按当日实时涨跌板块已跌破 10 日线的数量。
        "live_broken": 0,
        # 方案二（2026-10-25 新增四条件，均线低价口径）
        "ma5_hold": 0,        # ③ 近 3 日收盘不破 5 日线
        "price_cap": 0,       # ④ 现价 ≤ 20 元 = 最终
        # 方案三（2026-10-28 新增六条件，周涨幅温和口径；① 复用 limit_up）
        "week_band": 0,       # ②③ 周累计涨跌幅在 [-15%, +30%] 区间
        "week_board": 0,      # ④ 所属板块在 10 日线上方（截至昨收）
        "week_price": 0,      # ⑤ 现价 < 15 元
        "week_amount": 0,     # ⑥ 近日成交额 > 5 亿元 = 最终
    }


def _build_limit_up_items(
    pools: dict[str, list[dict[str, Any]]],
    trade_dates: list[str],
    universe: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    合并 5 日涨停池 -> 五日内涨停候选（条件 A）。

    同一只股票可能多日涨停：limit_up_days 记录全部涨停日，
    limit_up_date/streak/limit_up_pct 取「最近一次」涨停日的数据。

    trade_dates 为升序的「近 N 个已定稿交易日」，最后一个元素即当前
    trade_date（最新交易日）。因此：

      days_since_limit_up = 0  -> 最后一次涨停就发生在 trade_date 当天（今日涨停）
      days_since_limit_up = N  -> 最后一次涨停在 trade_date 往前第 N 个交易日

    即：按「交易日」计数（跳过周末与节假日，不是自然日），
    0 表示 trade_date 自身；前端 0 渲染为「今日涨停」，N 渲染为「T-N」。
    """
    merged: dict[str, dict[str, Any]] = {}
    for trade_date in trade_dates:
        for row in pools.get(trade_date, []):
            entry = merged.setdefault(
                row["code"],
                {"code": row["code"], "name": row["name"], "days": [], "last": None},
            )
            entry["days"].append(trade_date)
            if entry["last"] is None or trade_date > entry["last"]["date"]:
                entry["last"] = row
            if not entry["name"]:
                entry["name"] = row["name"]

    day_index = {trade_date: index for index, trade_date in enumerate(trade_dates)}
    last_index = len(trade_dates) - 1
    items: list[dict[str, Any]] = []
    for code, entry in merged.items():
        quote = universe.get(code) or {}
        last = entry["last"] or {}
        days = sorted(set(entry["days"]))
        last_day = days[-1] if days else ""
        # 交易日偏移：0 = trade_date 当天，N = trade_date 往前第 N 个交易日
        days_since = (last_index - day_index.get(last_day, last_index))
        price = quote.get("price")
        if price is None:
            price = last.get("price")
        change_pct = quote.get("change_pct")
        if change_pct is None:
            change_pct = last.get("change_pct")
        turnover_rate = quote.get("turnover_rate")
        if turnover_rate is None:
            turnover_rate = last.get("turnover_rate")
        market_cap = quote.get("market_cap")
        items.append(
            {
                "code": code,
                "name": quote.get("name") or entry["name"] or last.get("name") or "",
                "price": _round2(price),
                "change_pct": _round2(change_pct),
                "days_since_limit_up": int(days_since),
                "limit_up_date": last_day,
                "streak": int(last.get("streak") or 1),
                "turnover_rate": _round2(turnover_rate),
                "market_cap": _num(market_cap),
                # 成交额（元）只有 universe 快照里有，随候选行带出供方案三条件⑥使用
                "amount": _num(quote.get("amount")),
                "limit_up_pct": _round2(last.get("change_pct")),
                # 主力净流入暂无可用数据源（push2 全域被重置），契约允许 null
                "main_inflow": None,
                # 兼容旧契约字段名
                "limit_up_days": days,
                "last_limit_up": last_day,
                "limit_up_count": len(days),
            }
        )

    items.sort(key=lambda row: (row["days_since_limit_up"], row["code"]))
    return items


def _make_pick_row(
    row: dict[str, Any],
    stat: dict[str, Any],
    change_3d: float,
    board: dict[str, Any],
    board_name: str,
    price: float | None,
) -> dict[str, Any]:
    """picks 行的公共拼装：三套筛选共用一套字段结构。"""
    live_gap = board.get("live_gap_pct")
    live_above = board.get("above_ma10_live")
    return {
        "code": row["code"],
        "name": row.get("name") or "",
        "price": _round2(price) if price is not None else None,
        "change_pct": row.get("change_pct"),
        "turnover_rate": row.get("turnover_rate"),
        "market_cap": row.get("market_cap"),
        "main_inflow": None,
        # 条件 A 明细
        "days_since_limit_up": row.get("days_since_limit_up"),
        "limit_up_date": row.get("limit_up_date"),
        "limit_up_pct": row.get("limit_up_pct"),
        "streak": row.get("streak"),
        "limit_up_count": row.get("limit_up_count"),
        "limit_up_days": row.get("limit_up_days"),
        # 条件 B 明细
        "change_3d": _round2(change_3d),
        "change_5d": _round2(stat.get("change_5d")),
        # 成交额（元，universe 快照的最新交易日）：方案三条件⑥用，其余方案作参考列
        "amount": row.get("amount"),
        # 均线参考（方案二的③；方案一的行里作附加参考）
        "ma5_hold_3d": stat.get("ma5_hold_3d"),
        # 板块明细：gap/hold 是「截至昨收」的正式口径
        "board_code": board.get("code") or "",
        "board_name": board.get("name") or board_name,
        "board_change_pct": board.get("change_pct"),
        "board_streak": board.get("streak") or 0,
        "board_gap_pct": board.get("gap_pct"),
        "board_hold_days": board.get("hold_days") or 0,
        "board_ma10": board.get("ma10"),
        # 板块当日实时涨跌，以及把它并进 10 日均线后的站位。
        # live_above 为 False 表示「今天盘中已经跌破」，这类行要在界面上标出来。
        "board_live_change_pct": board.get("live_change_pct"),
        "board_live_gap_pct": live_gap,
        "board_live_ma10": board.get("live_ma10"),
        "board_live_above": live_above,
        "board_live_known": live_above is not None,
    }


def _build_picks(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    universe: dict[str, dict[str, Any]],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """
    方案一（原有三条件，板块口径），返回 (picks, funnel)。

      A  在 limit_up_items 里（五日内涨停过）
      B  klines[code].change_3d >= DROP_LIMIT（近 3 日回调不超过 10%）
      C  所属板块在 board_index 里且 board["above_ma10"] 为真

    数据缺失时的取向（有意为之）：
      * 条件 B 缺日 K 数据 -> 不入选。拿不到近期走势就不该进这张表。
      * 条件 C 缺板块映射、或该板块取不到指数 -> 不计入 picks，
        但单独计数到 funnel["no_board"]，让人知道「差一步」的有多少。
    """
    funnel = _empty_funnel()
    funnel["universe"] = len(universe)
    funnel["limit_up"] = len(limit_up_items)

    picks: list[dict[str, Any]] = []
    passed_pullback = 0
    no_board = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}
        change_3d = stat.get("change_3d")
        # ---- 条件 B ----
        if change_3d is None or change_3d < DROP_LIMIT:
            continue
        passed_pullback += 1

        # ---- 条件 C ----
        #
        # 判定用「截至昨收」的口径：这是「盘后筛选」的正式定义，收盘数据不会像
        # 盘中行情那样跳，同一天重跑结果稳定，也能被缓存复现。
        # 但同时把「板块今天实时跌了多少、有没有因此破位」一路带出去：
        # 盘中拿昨收口径的 +1.65% 去看一个今天跌 5% 的板块，会得出相反结论。
        board_name = stock_boards.get(code) or ""
        board = board_index.get(board_name) if board_name else None
        if not board or not board.get("above_ma10"):
            no_board += 1
            continue

        picks.append(_make_pick_row(row, stat, change_3d, board, board_name, row.get("price")))

    funnel["pullback"] = passed_pullback
    funnel["board_hold"] = len(picks)
    funnel["no_board"] = no_board
    funnel["live_broken"] = sum(1 for p in picks if p.get("board_live_above") is False)

    # 排序：先看「刚涨停 + 板块最强」，即板块站位最高、涨停最近、回调最小
    picks.sort(
        key=lambda r: (
            -(r.get("board_gap_pct") or 0.0),
            r.get("days_since_limit_up") or 0,
            -(r.get("change_3d") or 0.0),
            r["code"],
        )
    )
    return picks, funnel


def _build_picks_ma5(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    方案二（2026-10-25 新增四条件，均线低价口径）。

      A  五日内涨停过（与方案一共用条件①）
      B  近 3 日累计回调 ≤ 10%（共用条件②）
      C  近 3 个交易日收盘都 ≥ 各自当日 5 日均线（个股自身均线，不涉板块）
      D  现价 ≤ 20 元

    板块信息不作门槛，仅随行带出参考。缺日 K / 缺价格一律不入选。
    """
    picks: list[dict[str, Any]] = []
    passed_ma5 = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}
        change_3d = stat.get("change_3d")
        # ---- 条件 B（共用） ----
        if change_3d is None or change_3d < DROP_LIMIT:
            continue

        # ---- 条件 C：近 3 日收盘不破当日 5 日线 ----
        if stat.get("ma5_hold_3d") is not True:
            continue
        passed_ma5 += 1

        # ---- 条件 D：现价不超过 20 元（实时价缺则退昨收；都没有不入选） ----
        price = row.get("price") or stat.get("close")
        if price is None or price > PRICE_CAP:
            continue

        board_name = stock_boards.get(code) or ""
        board = board_index.get(board_name) if board_name else {}
        picks.append(_make_pick_row(row, stat, change_3d, board or {}, board_name, price))

    funnel["ma5_hold"] = passed_ma5
    funnel["price_cap"] = len(picks)
    picks.sort(
        key=lambda r: (
            r.get("days_since_limit_up") or 0,
            -(r.get("change_3d") or 0.0),
            r.get("price") or 0.0,
            r["code"],
        )
    )
    return picks


def _build_picks_week(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    方案三（2026-10-28 新增六条件，周涨幅温和口径）。

      ① 五日内涨停过（与方案一/二共用条件①，直接复用 limit_up_items）
      ② 近 5 个交易日累计涨幅不超过 +30%   -> change_5d <= WEEK_GAIN_CAP
      ③ 近 5 个交易日累计跌幅不超过 -15%   -> change_5d >= WEEK_DROP_LIMIT
      ④ 所属板块运行在 10 日线上方（与方案一同一谓词 board["above_ma10"]，截至昨收口径）
      ⑤ 现价 < 15 元（严格小于）
      ⑥ 近日成交额 > 5 亿元（「近日」= universe 快照的最新交易日）

    缺数据（change_5d / 价格 / amount 为 None）一律不入选，与既有原则一致。
    """
    picks: list[dict[str, Any]] = []
    passed_band = 0
    passed_board = 0
    passed_price = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}
        change_5d = stat.get("change_5d")
        # ---- 条件②③：周涨跌幅落在 [-15%, +30%] 区间 ----
        if change_5d is None or not (WEEK_DROP_LIMIT <= change_5d <= WEEK_GAIN_CAP):
            continue
        passed_band += 1

        # ---- 条件④：板块不破 10 日线（复用方案一的 above_ma10 判定） ----
        board_name = stock_boards.get(code) or ""
        board = board_index.get(board_name) if board_name else None
        if not board or not board.get("above_ma10"):
            continue
        passed_board += 1

        # ---- 条件⑤：现价严格小于 15 元（实时价缺则退昨收；都没有不入选） ----
        price = row.get("price") or stat.get("close")
        if price is None or price >= WEEK_PRICE_CAP:
            continue
        passed_price += 1

        # ---- 条件⑥：近日成交额 > 5 亿元 ----
        amount = row.get("amount")
        if amount is None or amount <= WEEK_AMOUNT_MIN:
            continue

        picks.append(
            _make_pick_row(row, stat, stat.get("change_3d"), board, board_name, price)
        )

    funnel["week_band"] = passed_band
    funnel["week_board"] = passed_board
    funnel["week_price"] = passed_price
    funnel["week_amount"] = len(picks)
    # 排序：成交额降序（资金关注度优先）-> 涨停越近越靠前 -> 代码兜底保证稳定
    picks.sort(
        key=lambda r: (
            -(r.get("amount") or 0.0),
            r.get("days_since_limit_up") or 0,
            r["code"],
        )
    )
    return picks


def _build_result(
    trade_date: str,
    generated_at: str,
    elapsed_ms: int,
    universe: dict[str, dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    pools: dict[str, list[dict[str, Any]]],
    limit_up_dates: list[str],
    boards: list[dict[str, Any]],
    boards_scanned: int,
    board_index: dict[str, dict[str, Any]],
    stock_boards: dict[str, str],
    members_scanned: int,
    sources: list[dict[str, Any]],
    from_disk: bool = False,
) -> dict[str, Any]:
    """把各数据源的原始结果组装成前端契约结构。"""
    limit_up_items = _build_limit_up_items(pools, limit_up_dates, universe)
    picks, funnel = _build_picks(limit_up_items, klines, universe, stock_boards, board_index)
    picks_ma5 = _build_picks_ma5(limit_up_items, klines, funnel, stock_boards, board_index)
    picks_week = _build_picks_week(limit_up_items, klines, funnel, stock_boards, board_index)

    # 方案一按「板块今天盘中是否已破位」把入选股分成两组：
    # 右边那组不是被删除，而是单独挂出来提醒 —— 它们昨天收盘时确实符合三条件，
    # 但今天所属板块已经跌到 10 日线下面了。直接静默丢掉会让用户以为原来的名单消失。
    live_ok = [p for p in picks if p.get("board_live_above") is not False]
    live_broken = [p for p in picks if p.get("board_live_above") is False]

    groups = _empty_groups()
    groups["picks"]["count"] = len(live_ok)
    groups["picks"]["items"] = live_ok
    groups["picks_live_broken"]["count"] = len(live_broken)
    groups["picks_live_broken"]["items"] = live_broken
    groups["picks_ma5"]["count"] = len(picks_ma5)
    groups["picks_ma5"]["items"] = picks_ma5
    groups["picks_week"]["count"] = len(picks_week)
    groups["picks_week"]["items"] = picks_week
    groups["board_ref"]["count"] = len(boards)
    groups["board_ref"]["items"] = boards
    groups["board_ref"]["scanned"] = boards_scanned

    result: dict[str, Any] = {
        "trade_date": trade_date,
        "generated_at": generated_at,
        "as_of": generated_at,      # 旧契约字段名，与 generated_at 同值
        "from_cache": False,        # 由 _mark_cache 按命中情况覆写
        "from_disk": from_disk,
        "scan": {
            "universe": len(universe),
            "scanned": len(universe),
            "klines_scanned": len(klines),
            "boards_scanned": boards_scanned,
            "members_scanned": members_scanned,
            "elapsed_ms": int(elapsed_ms),
        },
        "funnel": funnel,
        "sources": sources,
        "error": "",
    }
    result.update(groups)

    # ---- 兼容旧契约：平铺键名 ----
    result["scanned"] = len(universe)
    result["limit_up_days"] = list(limit_up_dates)
    result["limit_up_stocks"] = limit_up_items
    result["streak_boards"] = boards

    return result


def _degraded_result(trade_date: str, message: str, elapsed_ms: int, sources: list[dict[str, Any]]) -> dict[str, Any]:
    """全部数据源都不可用时的降级结果：结构完整、error 非空。"""
    result = _build_result(
        trade_date=trade_date,
        generated_at=_now_str(),
        elapsed_ms=elapsed_ms,
        universe={},
        klines={},
        pools={},
        limit_up_dates=[],
        boards=[],
        boards_scanned=0,
        board_index={},
        stock_boards={},
        members_scanned=0,
        sources=sources,
    )
    result["error"] = message
    return result


# ============================================================
# 主流程
# ============================================================


def _scan(force: bool = False) -> dict[str, Any]:
    """真正执行一次全量扫描（调用方需已持有 _SCAN_LOCK）。"""
    started = time.monotonic()
    trade_date = _latest_trade_date()
    limit_up_dates = _recent_trade_dates(LIMIT_UP_LOOKBACK)
    sources: list[dict[str, Any]] = []

    # 第二步：全市场快照（后续所有清单都要用它补名称/现价）
    try:
        universe = _fetch_universe()
        universe_error = ""
    except Exception as exc:  # noqa: BLE001
        universe = {}
        universe_error = str(exc)
    sources.append(
        _source_status(
            "新浪行情",
            bool(universe),
            f"{len(universe)} 只" if universe else f"失败: {universe_error or '无数据'}",
        )
    )

    # 第二步：涨停池（决定条件 A 的候选集，后面日 K 只扫这几十只）
    pools: dict[str, list[dict[str, Any]]] = {}
    try:
        pools = _fetch_limit_up_pools(limit_up_dates)
    except Exception as exc:  # noqa: BLE001
        print(f"  [Watchlist] pools 扫描失败: {exc}")

    # 条件 B 只需要「近期涨停过」的这几十只的日 K：
    # 全市场 5575 只约 39s 且会在 120s 超时下丢掉尾部结果，
    # 而丢掉的恰恰可能是入选股（曾实测只剩 4112/5575，漏判 17 只）。
    candidate_codes = {
        row["code"] for rows in pools.values() for row in rows if row.get("code")
    }
    candidate_universe = {
        code: row for code, row in universe.items() if code in candidate_codes
    }

    # 第三步：候选股日 K / 板块扫描两路并行（彼此无依赖）
    klines: dict[str, dict[str, Any]] = {}
    board_result: dict[str, Any] = {"boards": [], "scanned": 0, "ok": False, "index": {}, "all": []}
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="wl-scan") as pool:
        futures = {}
        if candidate_universe:
            futures[pool.submit(_fetch_klines, candidate_universe)] = "klines"
        futures[pool.submit(_fetch_streak_boards, trade_date, INCLUDE_CONCEPTS)] = "boards"
        for future in as_completed(futures):
            kind = futures[future]
            try:
                value = future.result()
            except Exception as exc:  # noqa: BLE001 - 单路失败不影响其他路
                print(f"  [Watchlist] {kind} 扫描失败: {exc}")
                value = None
            if kind == "klines" and isinstance(value, dict):
                klines = value
            elif kind == "boards" and isinstance(value, dict):
                board_result = value

    # 第三步：个股 -> 行业板块 映射（条件 C 的输入，依赖板块名录）
    board_index: dict[str, dict[str, Any]] = board_result.get("index") or {}
    stock_boards: dict[str, str] = {}
    members_scanned = 0
    board_list: list[tuple[str, str]] = list(board_result.get("all") or [])
    known_boards: dict[str, str] = {name: code for name, code in board_list}
    if not board_list:
        try:
            board_list = _fetch_board_names(concept=INCLUDE_CONCEPTS)
            known_boards = {name: code for name, code in board_list}
        except Exception as exc:  # noqa: BLE001
            print(f"  [Watchlist] 板块名录获取失败: {exc}")
    if board_list:
        try:
            stock_boards, members_scanned = _fetch_stock_boards(
                board_list, pools, known_boards
            )
        except Exception as exc:  # noqa: BLE001
            print(f"  [Watchlist] 板块成分股映射失败: {exc}")

    pool_total = sum(len(rows) for rows in pools.values())
    pools_ok = any(pools.get(day) for day in limit_up_dates)
    sources.append(
        _source_status(
            "东财涨停池",
            pools_ok,
            f"{len([d for d in limit_up_dates if pools.get(d)])}/{len(limit_up_dates)} 个交易日 共 {pool_total} 条",
        )
    )
    sources.append(
        _source_status(
            "新浪日K",
            bool(klines) or not candidate_universe,
            f"{len(klines)}/{len(candidate_universe)} 只候选股"
            if candidate_universe
            else "无涨停候选",
        )
    )
    sources.append(
        _source_status(
            "同花顺板块",
            bool(board_result.get("ok")),
            f"{board_result.get('scanned', 0)} 个板块，站上 10 日线 {len(board_result.get('boards') or [])} 个",
        )
    )
    sources.append(
        _source_status(
            "板块成分股",
            bool(stock_boards),
            f"{len(stock_boards)} 只个股已归属行业板块（成分页 {members_scanned} 条）",
        )
    )

    elapsed_ms = int((time.monotonic() - started) * 1000)

    if not universe and not klines and not pool_total and not board_result.get("boards"):
        return _degraded_result(
            trade_date,
            "全部数据源均不可用（新浪行情 / 东财涨停池 / 新浪日K / 同花顺板块），请稍后重试",
            elapsed_ms,
            sources,
        )

    result = _build_result(
        trade_date=trade_date,
        generated_at=_now_str(),
        elapsed_ms=elapsed_ms,
        universe=universe,
        klines=klines,
        pools=pools,
        limit_up_dates=limit_up_dates,
        boards=board_result.get("boards") or [],
        boards_scanned=int(board_result.get("scanned") or 0),
        board_index=board_index,
        stock_boards=stock_boards,
        members_scanned=members_scanned,
        sources=sources,
    )
    if not universe:
        result["error"] = "全市场快照获取失败，现价/换手率/市值可能缺失"

    # 次日验证钩子：今天这份快照的 change_pct 就是「昨日选股」的次日涨跌。
    # 验证失败绝不能影响扫描产物本身，所以整段吞掉只打日志。
    try:
        from services import ai_pick_service

        validated = ai_pick_service.auto_validate(trade_date, universe)
        if validated:
            print(f"  [AiPick] 已验证 {validated} 个批次的次日表现")
    except Exception as exc:  # noqa: BLE001
        print(f"  [AiPick] 次日验证跳过: {exc}")

    return result


def build_watchlist(force: bool = False) -> dict[str, Any]:
    """
    盘后自选筛选主入口。

    force=True 绕过内存与磁盘缓存，强制重扫（约 40~50 秒）。
    默认按最新交易日复用缓存：命中即近零耗时返回。

    并发语义：同一时刻只跑一次扫描，第二个调用者会在 _SCAN_LOCK 上「等待」，
    取得锁后命中刚写入的缓存直接返回，因此既不会重复扫描，也不会拿到不一致数据。
    """
    trade_date = _latest_trade_date()

    if not force:
        with _CACHE_LOCK:
            if (
                _MEM_CACHE.get("payload") is not None
                and _MEM_CACHE.get("trade_date") == trade_date
                and time.monotonic() - float(_MEM_CACHE.get("at") or 0.0) < WATCHLIST_TTL
            ):
                return _mark_cache(
                    _MEM_CACHE["payload"], from_disk=bool(_MEM_CACHE.get("from_disk"))
                )

        with _SCAN_LOCK:
            # 双检：可能在等锁期间已经有别的线程写好了缓存
            if not force:
                with _CACHE_LOCK:
                    if (
                        _MEM_CACHE.get("payload") is not None
                        and _MEM_CACHE.get("trade_date") == trade_date
                        and time.monotonic() - float(_MEM_CACHE.get("at") or 0.0) < WATCHLIST_TTL
                    ):
                        return _mark_cache(
                            _MEM_CACHE["payload"], from_disk=bool(_MEM_CACHE.get("from_disk"))
                        )

            disk = _load_disk_cache(trade_date)
            if disk is not None:
                with _CACHE_LOCK:
                    _MEM_CACHE.update(
                        {
                            "trade_date": trade_date,
                            "at": time.monotonic(),
                            "payload": disk,
                            "from_disk": True,
                        }
                    )
                # 磁盘命中：本次进程并没有重新扫描，数据来自上一次写盘
                return _mark_cache(disk, from_disk=True)

            result = _scan(force=True)
            with _CACHE_LOCK:
                _MEM_CACHE.update(
                    {
                        "trade_date": trade_date,
                        "at": time.monotonic(),
                        "payload": result,
                        "from_disk": False,
                    }
                )
            _save_disk_cache(trade_date, result)
            return _mark_cache(result, from_cache=False, from_disk=False)

    # force=True：同样串行，避免与普通请求重复扫描
    with _SCAN_LOCK:
        result = _scan(force=True)
        with _CACHE_LOCK:
            _MEM_CACHE.update(
                {
                    "trade_date": trade_date,
                    "at": time.monotonic(),
                    "payload": result,
                    "from_disk": False,
                }
            )
        _save_disk_cache(trade_date, result)
        return _mark_cache(result, from_cache=False, from_disk=False)


def degraded_payload(message: str) -> dict[str, Any]:
    """
    把任意异常包装成结构完整的降级响应（供路由层兜底使用）。

    三组清单对象始终存在且 items 为空数组，前端无需为异常路径写第二套分支。
    """
    return _degraded_result(_latest_trade_date(), message, 0, [])


def _mark_cache(
    payload: dict[str, Any],
    from_cache: bool = True,
    from_disk: bool | None = None,
) -> dict[str, Any]:
    """
    给结果打上缓存标记后返回。

    发布「浅拷贝」：调用方可能就地读取，但不应该改动进程内缓存本体。

    from_disk 必须由调用方显式指定：缓存命中有两种来源（内存 / 开机后从磁盘
    恢复），而磁盘里存的那份 payload 自带的 from_disk 是「写盘当时」的值，
    直接沿用会把「重启后读盘」误报成「没走缓存」。
    """
    clone = dict(payload)
    clone["from_cache"] = from_cache
    if from_disk is not None:
        clone["from_disk"] = from_disk
    return clone
