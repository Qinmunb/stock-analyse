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

import functools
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
from services import severe_anomaly, intraday_screen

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
KLINE_DATALEN = 65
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

# 方案三（2026-11-18 改版）：三条件 · 强势加速口径
# 原「六条件 · 周涨幅温和口径」（周涨幅区间 + 板块站上 10 日线 + 现价 <15 元 + 成交额 >5 亿）
# 在 50 个交易日 12835 条涨停候选上回测胜率只有 35.4%，是全套里最差的一组，
# 已整体下线，换成下面这条「当日涨停 + 强势加速」。
STRONG_GAIN_MIN = 30.0       # 近 5 个交易日累计涨幅 > +30%（严格大于）
STRONG_MA5_GAP_MIN = 15.0    # 收盘价偏离 5 日均线的百分比 ≥ 15%（含边界）

# 方案四 / 方案五（2026-11-24 新增）：封板口径，来自最近 60 日胜率挖掘
# （C:/dsh-workspace/stock_verify，2026-09-01~11-23 共 54 个交易日、12964 条
#  「五日内涨停」候选上回测，T 日收盘买入、T+1 收盘卖出口径）：
#   二条件 = 近 5 日累计涨幅 > +30% + T 日收盘封板（收盘=最高）
#            胜率 63.6%（含一字板）/ 59.9%（剔一字板），均 +2.79% / +2.20%
#   三条件 = 上式 + 连板 ≥ 2
#            胜率 64.8%（含一字板）/ 60.4%（剔一字板），均 +2.89% / +2.22%
# 是全套里唯二稳定站上 60%（剔一字板后仍 ≥59.5%）的组合，故加进代码。
# 同时下线原「四条件 · 均线低价口径」（胜率仅 39.4%，负 alpha）。
SEALED_GAIN_MIN = 30.0       # 近 5 个交易日累计涨幅 > +30%（严格大于）
SEALED_STREAK_MIN = 2        # 连板数 ≥ 2（二条件不校验、三条件校验）

# 方案六（2026-11-25 新增）：四条件 · 加速封板口径（盘中可执行版）
# 在「扫盘池」上把前面所有回测里最有效的 4 个盘中可见因子全部叠加：
#   ① 当日开盘涨幅 > 3%            -> t_open_chg > COMBO_OPEN_CHG_MIN
#   ② 近 5 日累计涨幅 > +30%       -> change_5d > COMBO_GAIN_MIN
#   ③ 连板数 ≥ 2                   -> streak >= COMBO_STREAK_MIN
#   ④ 收盘价偏离 5 日均线 15%~20%  -> COMBO_MA5_GAP_LOW <= ma5_gap < COMBO_MA5_GAP_HIGH
#   ⑤ T 日收盘封板（收盘=最高）     -> sealed is True（打板成交的前提）
# 回测（C:/dsh-workspace/stock_verify，2026-09-01~11-23 共 54 个交易日、12964 条
# 「五日内涨停」候选，T 日打板买入、T+1 开盘卖出口径）：
#   触板候选 173 个 / 51 天，其中真封板 154 个（封板率 89.0%），
#   封板后次日胜率 66.9%、均 +3.66%、中位 +4.70% —— 是全套里期望最高的一组。
# ④ 的口径用「收盘价（=涨停价）偏离最近 5 日收盘均价」，与 s58/s59 完全一致。
COMBO_GAIN_MIN = 30.0        # ② 近 5 日累计涨幅 > +30%（严格大于）
COMBO_OPEN_CHG_MIN = 3.0     # ① 当日开盘涨幅 > +3%（严格大于）
COMBO_STREAK_MIN = 2         # ③ 连板数 ≥ 2
COMBO_MA5_GAP_LOW = 15.0     # ④ 偏离 5 日均线下限（含）
COMBO_MA5_GAP_HIGH = 20.0    # ④ 偏离 5 日均线上限（不含）

# 方案七 / 方案八（2026-11-25 新增）：稳定 60%+ 口径 A / B（可执行 · 无封板要求）
# ------------------------------------------------------------------
# 与上面的 combo 最大的区别：**不要求「T 日收盘封板」**。封板需要等到收盘才知道，
# 而打板又买不到（一字板占 36%，回测 61% 的利润集中在这一字板上）。A / B 把封板
# 要求去掉，改成「全部条件在 T-1 收盘就能算清，T 日开盘价买入、T+1 收盘卖出」，
# 从而 100% 能成交，是真正落得了地的版本。
#
# 回测基线（C:/dsh-workspace/stock_verify/s71_playbook60.py，54 个交易日全市场重放）：
#   基础可执行候选 = 5日涨幅 >30% + 连板 ≥2 + 偏离5日均线 15%~20%（不含封板、不含开幅）
#                    → 全样本 n=530 / 172 天 / 胜率 54.2% / 均 +0.84%（对照基准）
#   方案A = 基础 + 连板≥4 + 股价≥10 元 + 前一日全市场上涨家数占比 ≥40%
#           → n=93 / 60 天 / 逐笔胜率 71.0% / 均 +4.17% / 中位 +4.99% / 最大回撤 -17.6%
#   方案B = 基础 + 连板≥3 + 5日涨幅≥40% + 股价≥10 元
#           → n=175 / 116 天 / 逐笔胜率 66.9% / 均 +3.29% / 中位 +4.63% / 最大回撤 -43.8%
# 两方案的共有项「股价≥10」只实现一次；与既有方案重叠的 5日涨幅/连板/偏离MA5
# 直接复用基础谓词，不重复定义（即"重复即合并"）。
STABLE_BASE_GAIN_MIN = 30.0    # 基础：近 5 日累计涨幅 > 30%（严格大于）
STABLE_BASE_STREAK_MIN = 2     # 基础：连板数 ≥ 2
STABLE_BASE_GAP_LOW = 15.0     # 基础：偏离 5 日均线下限（含）
STABLE_BASE_GAP_HIGH = 20.0    # 基础：偏离 5 日均线上限（不含）
STABLE_A_STREAK_MIN = 4        # 方案A：连板数 ≥ 4
STABLE_A_PRICE_MIN = 10.0      # 方案A：股价 ≥ 10 元
STABLE_A_BREADTH_MIN = 40.0    # 方案A：前一日全市场上涨家数占比 ≥ 40%
STABLE_B_STREAK_MIN = 3        # 方案B：连板数 ≥ 3
STABLE_B_PRICE_MIN = 10.0      # 方案B：股价 ≥ 10 元（与方案A 同口径，合并实现）
STABLE_B_GAIN_MIN = 40.0       # 方案B：近 5 日累计涨幅 ≥ 40%

# 严重异常波动过滤（2026-11-25 新增）

# 指数代码 -> 用于计算偏离值的对应指数（按股票代码前缀选）
INDEX_SH = severe_anomaly.BENCHMARKS["sh"]
INDEX_SZ = severe_anomaly.BENCHMARKS["sz"]
INDEX_CY = severe_anomaly.BENCHMARKS["cy"]
INDEX_KC = "sh000688"          # 科创50（688/689）
INDEX_HEADERS = {
    "Referer": "https://finance.sina.com.cn/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
}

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
    return intraday_screen.now_china().strftime("%Y-%m-%d %H:%M:%S")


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
        now = intraday_screen.now_china().replace(tzinfo=None)
        return now.replace(hour=int(hour), minute=int(minute), second=0, microsecond=0)
    except Exception:  # noqa: BLE001 - 配置写错时用默认值
        now = intraday_screen.now_china().replace(tzinfo=None)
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
    today = intraday_screen.now_china().date()
    if target < today:
        return True
    if target > today:
        return False
    return intraday_screen.now_china().replace(tzinfo=None) >= _settle_moment()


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
    cursor = intraday_screen.now_china().date()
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
    return dates[-1] if dates else intraday_screen.now_china().date().isoformat()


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


def _limit_pct(code: str) -> float:
    """按代码前缀返回单日涨跌停幅度（%）。创业板/科创板 20%、北交所 30%、其余 10%。"""
    if code.startswith(("300", "301", "688", "689")):
        return 20.0
    if code.startswith(("8", "4", "9")):
        return 30.0
    return 10.0


def _index_for_code(code: str) -> str:
    """按股票代码选择用来算偏离值的对应指数。"""
    if code.startswith(("300", "301")):
        return INDEX_CY
    if code.startswith(("688", "689")):
        return INDEX_KC
    if code.startswith("6"):
        return INDEX_SH
    return INDEX_SZ


def _fetch_one_index(idx_code: str) -> dict[str, float] | None:
    """拉单个指数的日 K，返回 {日期: 当日涨跌幅%}。"""
    url = f"{SINA_KLINE_URL}?symbol={idx_code}&scale=240&ma=no&datalen={KLINE_DATALEN + 2}"
    try:
        resp = requests.get(url, headers=INDEX_HEADERS, timeout=TIMEOUT)
        resp.raise_for_status()
        bars = resp.json()
    except Exception:  # noqa: BLE001
        return None
    if not isinstance(bars, list) or len(bars) < 2:
        return None
    out: dict[str, float] = {}
    prev = None
    for bar in bars:
        day = bar.get("day") if isinstance(bar, dict) else None
        close = _opt_float(bar.get("close") if isinstance(bar, dict) else None)
        if day is None or close is None:
            prev = close if close is not None else prev
            continue
        if prev:
            out[str(day)] = (close / prev - 1.0) * 100.0
        prev = close
    return out or None


def _fetch_index_changes() -> dict[str, dict[str, float]]:
    """并行拉 4 大指数的逐日涨跌幅，返回 {指数代码: {日期: 涨跌幅%}}。"""
    codes = [INDEX_SH, INDEX_SZ, INDEX_CY, INDEX_KC]
    results = _parallel_map(codes, _fetch_one_index, len(codes), TIMEOUT * 2)
    return {
        code: (res or {})
        for code, res in zip(codes, results)
        if res
    }


def _compute_anomaly(code, kept_bars, closes, index_changes):
    return severe_anomaly.compute_forecast(code, kept_bars, closes, index_changes)


def _fetch_kline_stats(symbol: str, index_changes: dict[str, dict[str, float]] | None = None, live_quotes=None, live_date=None, previous_day=None) -> dict[str, Any] | None:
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
    if live_date:
        quote = (live_quotes or {}).get(symbol)
        if not quote:
            return None
        bars = intraday_screen.current_bar(bars, quote, live_date, previous_day)

    closes: list[float] = []
    kept_bars: list[dict[str, Any]] = []
    for bar in bars:
        if not isinstance(bar, dict) or (bar.get("day") and str(bar["day"])[:10] != live_date and not _is_settled(str(bar["day"])[:10])):
            continue
        value = _opt_float(bar.get("close") if isinstance(bar, dict) else None)
        if value is None:
            continue
        closes.append(value)
        kept_bars.append(bar)
    if len(closes) < 4 or not closes[3]:
        return None

    change_3d = (closes[-1] / closes[-4] - 1.0) * 100.0
    change_5d = (closes[-1] / closes[-6] - 1.0) * 100.0 if len(closes) >= 6 and closes[-6] else None

    # 条件 C（2026-10-25）：最近 3 个交易日的收盘价都 ≥ 各自当日的 5 日均线。
    # MA5 从第 5 根起才有，近 3 日各自的 MA5 共需 7 根；不足时置 None，
    # 调用方按「缺数据不入选」处理。
    ma5_hold_3d: bool | None = None
    window = STOCK_MA_DAYS
    if len(closes) >= STOCK_MA_DAYS + STOCK_MA_HOLD_DAYS - 1:
        ma5_series = [
            sum(closes[i - window + 1 : i + 1]) / window
            for i in range(len(closes) - 1, len(closes) - 1 - STOCK_MA_HOLD_DAYS, -1)
        ]
        recent_closes = closes[len(closes) - 1 : len(closes) - 1 - STOCK_MA_HOLD_DAYS : -1]
        ma5_hold_3d = all(c >= m for c, m in zip(recent_closes, ma5_series))

    # 方案三（2026-11-18）：收盘价偏离 5 日均线的百分比，
    # 口径 =（当日收盘 / 最近 5 个交易日收盘均价 - 1）× 100，含当日那一根。
    # 与回测脚本 s6_candidates.py:181 的 ma5_gap 完全一致；5 根即可算。
    ma5_gap: float | None = None
    if len(closes) >= window:
        ma5 = sum(closes[-window:]) / window
        if ma5:
            ma5_gap = (closes[-1] / ma5 - 1.0) * 100.0

    # 方案四/五（2026-11-24 新增）：封板口径需要 T 日（最后一根）的 高/开，
    # 以及前一根收盘，用来判定「收盘封在最高价」与「当日开盘涨幅」。
    sealed: bool | None = None
    t_open_chg: float | None = None
    last_bar = kept_bars[-1] if kept_bars else None
    if isinstance(last_bar, dict):
        t_high = _opt_float(last_bar.get("high"))
        t_open = _opt_float(last_bar.get("open"))
        if t_high is not None:
            # 与回测口径一致：|收盘 - 最高| < 1e-9 即视为封板
            sealed = abs(closes[-1] - t_high) < 1e-9
        if t_open is not None and len(closes) >= 2 and closes[-2]:
            t_open_chg = (t_open / closes[-2] - 1.0) * 100.0

    # 严重异常波动风险（2026-11-25 新增）：需要传入对应的 4 大指数逐日涨跌幅。
    code = symbol[2:] if len(symbol) > 2 else symbol
    anomaly = _compute_anomaly(code, kept_bars, closes, index_changes)
    if live_date:
        sealed = intraday_screen.at_limit(live_quotes[symbol])

    return {
        "change_3d": _round2(change_3d),
        "change_5d": _round2(change_5d),
        "close": _round2(closes[-1]),
        "ma5_hold_3d": ma5_hold_3d,
        "ma5_gap": _round2(ma5_gap),
        "sealed": sealed,
        "t_open_chg": _round2(t_open_chg),
        **anomaly,
    }


def _fetch_klines(
    universe: dict[str, dict[str, Any]],
    index_changes: dict[str, dict[str, float]] | None = None,
    live_quotes=None, live_date=None, previous_day=None,
) -> dict[str, dict[str, Any]]:
    """日 K 扫描，返回 {code: {change_3d, change_5d, close, ...}}。

    只对传入的 universe 取数，因此要把真正需要日 K 的股票传进来——
    当前只有「五日内涨停」的候选会用到 change_3d（条件 B），
    全市场 5575 只扫一遍既慢又会在 120s 超时下丢结果。

    index_changes 用于计算「严重异常波动」的偏离值（个股涨跌幅 − 对应指数涨跌幅）。
    """
    symbols = [row["symbol"] for row in universe.values() if row.get("symbol")]
    # partial 让每个候选股都带上同一份指数涨跌幅快照（避免重复拉指数）
    fetcher = functools.partial(_fetch_kline_stats, index_changes=index_changes, live_quotes=live_quotes, live_date=live_date, previous_day=previous_day)
    stats = _parallel_map(symbols, fetcher, KLINE_WORKERS, KLINE_TIMEOUT)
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
        date_col = _pick_column(frame, ("日期", "date"), frame.columns[0])
        history_date = str(frame.iloc[-1][date_col])[:10] if len(frame) else ""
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
            "history_date": history_date,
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
_LIVE_CACHE: dict[str, Any] = {"payload": None, "at": 0.0}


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
        return result if isinstance(result, dict) and result.get("screen_rule_version") == severe_anomaly.RULE_VERSION else None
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
        _LIVE_CACHE.update(payload=None, at=0.0)
        _MEM_CACHE.update(
            {"trade_date": None, "at": 0.0, "payload": None, "from_disk": False}
        )


def cache_state(mode="close") -> dict[str, Any]:
    """
    只读探测缓存状态，不触发扫描（供 /api/watchlist/status 使用）。

    stale=True 表示磁盘上有缓存，但它的 trade_date 不是当前最新交易日。
    """
    effective = intraday_screen.screen_mode(mode, settle=_SETTLE_TIME)
    if effective == "intraday":
        day = intraday_screen.now_china().date().isoformat()
        with _CACHE_LOCK:
            payload = _LIVE_CACHE.get("payload")
            cached = bool(payload and payload.get("trade_date") == day and time.monotonic() - _LIVE_CACHE["at"] < intraday_screen.TTL)
        return {"trade_date": day, "cached": cached, "generated_at": payload.get("generated_at", "") if payload else "", "scan": payload.get("scan") if payload else None, "stale": bool(payload and not cached), "screen_mode": "intraday", "provisional": True}
    trade_date = _latest_trade_date()
    with _CACHE_LOCK:
        mem = _MEM_CACHE.get("payload")
        if mem is not None and mem.get("screen_rule_version") == severe_anomaly.RULE_VERSION and _MEM_CACHE.get("trade_date") == trade_date:
            return {
                "screen_mode": "close", "provisional": False,
                "trade_date": trade_date,
                "cached": True,
                "generated_at": mem.get("generated_at", ""),
                "scan": mem.get("scan"),
                "stale": False,
            }
        disk = _load_disk_cache(trade_date)
        if disk is not None:
            return {
                "screen_mode": "close", "provisional": False,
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
        "screen_mode": "close", "provisional": False,
        "trade_date": trade_date,
        "cached": False,
        "generated_at": stale_at,
        "scan": None,
        "stale": bool(stale_date),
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
        "picks_week": {
            "label": "三条件 · 强势加速口径",
            "hint": "当日涨停 · 近 5 日累计涨幅 >30% · 收盘偏离 5 日均线 ≥15%",
            "count": 0,
            "items": [],
        },
        # 方案四（2026-11-24 新增）：二条件 · 强势封板口径
        "picks_dual": {
            "label": "二条件 · 强势封板口径",
            "hint": "近 5 日累计涨幅 >30% · T 日收盘封板（收盘价 = 当日最高价）",
            "count": 0,
            "items": [],
        },
        # 方案五（2026-11-24 新增）：三条件 · 封板连板口径
        "picks_triple": {
            "label": "三条件 · 封板连板口径",
            "hint": "近 5 日累计涨幅 >30% · T 日收盘封板 · 连板数 ≥2",
            "count": 0,
            "items": [],
        },
        # 方案六（2026-11-25 新增）：四条件 · 加速封板口径（盘中可执行）
        "picks_combo": {
            "label": "四条件 · 加速封板口径",
            "hint": "当日开盘涨幅 >3% · 近 5 日累计涨幅 >30% · 连板数 ≥2 · 偏离 5 日均线 15%~20% · T 日收盘封板",
            "count": 0,
            "items": [],
        },
        # 方案七（2026-11-25 新增）：稳定A · 高胜率低回撤（可执行，不要求封板）
        "picks_stable_a": {
            "label": "稳定A · 连板≥4+中价+大盘不弱",
            "hint": "筛选日涨停 · 5日涨幅>30% · 偏离5日线15%~20% · 连板≥4 · 股价≥10元 · 前一日全市场上涨家数≥40%",
            "count": 0,
            "items": [],
        },
        # 方案八（2026-11-25 新增）：稳定B · 宽口径（可执行，不要求封板）
        "picks_stable_b": {
            "label": "稳定B · 连板≥3+5日≥40%+中价",
            "hint": "筛选日涨停 · 5日涨幅>30% · 偏离5日线15%~20% · 连板≥3 · 5日涨幅≥40% · 股价≥10元",
            "count": 0,
            "items": [],
        },
        # 方案九（2026-11-25 新增）：合并池 · 四口径并集（去重）
        "picks_merged": {
            "label": "合并池 · 四口径并集",
            "hint": "二条件强势封板 ∪ 三条件封板连板 ∪ 四条件加速封板 ∪ 三条件强势加速（同一只股票只出现一次，行内标注命中哪几个口径）",
            "count": 0,
            "items": [],
        },
        # 方案十（2026-11-25 新增）：已剔除 · 严重异动风险
        "picks_anomaly": {
            "label": "已剔除 · 严重异动风险",
            "hint": "仅剔除明日正涨幅在涨停范围内即可新触发严重异动累计线的股票：10日内偏离+100%或30日内+200%。按明日基准指数涨跌0%估算；普通异动、今日已达线、数据或公告重置依据不足均不据此剔除。次数型未接公告，不自动判断。",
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
    """各套筛选的收敛漏斗：每一步剩下多少只，让筛选结果可解释。"""
    return {
        # 方案一（原有三条件，板块口径）
        "universe": 0,        # 全市场样本
        "limit_up": 0,        # ① 五日内涨停
        "pullback": 0,        # ② 再叠加「三日内回调 ≤ 10%」
        "board_hold": 0,      # ③ 再叠加「板块不破 10 日线」（截至昨收口径）= 最终
        "no_board": 0,        # 因板块映射缺失/板块数据缺失而未入选的数量
        # 截至昨收符合条件、但按当日实时涨跌板块已跌破 10 日线的数量。
        "live_broken": 0,
        # 方案三（2026-11-18 改版三条件，强势加速口径；① 复用 limit_up）
        # ① 当日涨停（days_since_limit_up == 0）
        "strong_today": 0,    # ② 当日涨停 = 条件①
        "strong_gain": 0,     # ③ 再叠加「近 5 日累计涨幅 > 30%」
        "strong_gap": 0,      # ④ 再叠加「偏离 5 日均线 ≥ 15%」= 最终
        "strong_missing": 0,  # 因 5 日涨幅 / 偏离度缺数据而未入选的数量
        # 方案四/五（2026-11-24 新增，封板口径；② 复用 strong_gain 的「5 日涨幅」步）
        "sealed_gain": 0,     # 二条件：近 5 日累计涨幅 > 30%
        "sealed_close": 0,    # 二条件：再叠加「T 日收盘封板」= 最终（二条件）
        "sealed_streak": 0,   # 三条件：再叠加「连板 ≥ 2」= 最终（三条件）
        "sealed_missing": 0,  # 因 5 日涨幅 / 封板 / 连板缺数据而未参与判定的数量
        # 方案六（2026-11-25 新增，四条件 · 加速封板；逐级收敛）
        "combo_open": 0,      # ① 当日开盘涨幅 > 3%
        "combo_gain": 0,      # ② 再叠加「近 5 日累计涨幅 > 30%」
        "combo_streak": 0,    # ③ 再叠加「连板 ≥ 2」
        "combo_gap": 0,       # ④ 再叠加「偏离 5 日均线 15%~20%」（触板候选最终）
        "combo_sealed": 0,    # ⑤ 再叠加「T 日收盘封板」= 最终（可成交）
        "combo_missing": 0,   # 因开盘涨幅/5日涨幅/偏离度/封板缺数据而未入选的数量
        # 方案七/八（2026-11-25 新增，稳定A/B · 可执行不要求封板）
        "stable_today": 0,    # 筛选日涨停（days_since_limit_up==0）
        "stable_base": 0,     # 再叠加基础池：5日>30% + 连板≥2 + 偏离15~20%
        "stable_a_pool": 0,   # 方案A 过了连板≥4+价≥10 的数量（只差大盘门槛前）
        "stable_a": 0,        # 方案A 最终（再要求大盘上涨家数≥40%）
        "stable_b": 0,        # 方案B 最终（连板≥3 + 5日≥40% + 价≥10）
        "stable_missing": 0,  # 因 5日涨幅/偏离度/收盘价缺数据而未参与判定
        "stable_breadth": None,  # 当日全市场上涨家数占比（%，方案A 的择时开关）
        # 方案九（2026-11-25 新增，合并池 · 四口径并集去重）
        "merged_dual": 0,       # 来自二条件·强势封板
        "merged_triple": 0,     # 来自三条件·封板连板
        "merged_combo": 0,      # 来自四条件·加速封板
        "merged_week": 0,       # 来自三条件·强势加速
        "merged_union": 0,      # 并集去重后总数
        "merged_overlap": 0,    # 只被 1 个口径命中的数量（其余均为多口径重叠）
        # 方案十（2026-11-25 新增，严重异常波动风控过滤）
        "anomaly_triggered": 0,
        "anomaly_forecast": 0,
        "anomaly_excluded": 0,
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
    anomaly_fields = {key: value for key, value in stat.items() if key.startswith("anomaly_")}
    limit_pct = _limit_pct(row["code"])
    if "ST" in str(row.get("name") or "").upper() and limit_pct == 10:
        observed_limit = row.get("limit_up_pct")
        if observed_limit is None:
            anomaly_fields["anomaly_forecast"] = None
            anomaly_fields["anomaly_trigger_price"] = None
        elif observed_limit < 6:
            limit_pct = 5.0
    anomaly_fields = severe_anomaly.apply_limit(anomaly_fields, stat.get("close"), limit_pct)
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
        # 收盘偏离 5 日均线的百分比（方案三条件③；其余方案作参考列）
        "ma5_gap": _round2(stat.get("ma5_gap")),
        # 封板口径明细（方案四/五）：T 日收盘是否等于当日最高；T 日开盘涨幅
        "sealed": stat.get("sealed"),
        "t_open_chg": _round2(stat.get("t_open_chg")),
        # 严重异常波动风险（2026-11-25 新增）：10 日累计偏离、3 日异动次数、是否触发/临门
        "anomaly_dev10": _round2(stat.get("anomaly_dev10")),
        "anomaly_dev2": _round2(stat.get("anomaly_dev2")),
        "anomaly_events3": stat.get("anomaly_events3"),
        "anomaly_triggered": stat.get("anomaly_triggered"),
        "anomaly_forecast": stat.get("anomaly_forecast"),
        "anomaly_need": stat.get("anomaly_need"),
        "anomaly_limit_pct": stat.get("anomaly_limit_pct"),
        **anomaly_fields,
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


def _build_picks_sealed(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    方案四 / 方案五（2026-11-24 新增）：封板口径，一次遍历同时产出两组。

      二条件（picks_dual）：② 近 5 日累计涨幅 > +30%（严格）  ③ T 日收盘封板（收盘 = 最高）
      三条件（picks_triple）：二条件 + ④ 连板数 ≥ 2

    口径与 2026-09-01~11-23 共 54 个交易日、12964 条「五日内涨停」候选上的
    回测完全一致（T 日收盘买入、T+1 收盘卖出）：
      二条件 341 个信号 / 胜率 63.6% / 均 +2.79%（剔一字板 277 / 59.9% / +2.20%）
      三条件 287 个信号 / 胜率 64.8% / 均 +2.89%（剔一字板 225 / 60.4% / +2.22%）
    是所有已测口径里唯二能稳定站上 60% 的组合，全部收益来自「T 日封板资金」
    的隔夜溢价（次日开盘买不到封板价，盘中超额≈0）。

    条件不做「当日涨停」额外校验：T 日收盘封板即等价于当日涨停（收盘=最高且
    涨幅达到涨停幅度），复用 limit_up_items 已保证「近 5 日内至少涨停过一次」。

    缺数据（change_5d / sealed / streak 缺失）一律不入选。板块仅随行带出参考。
    """
    dual: list[dict[str, Any]] = []
    triple: list[dict[str, Any]] = []
    passed_gain = 0
    passed_close = 0
    missing = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}
        change_5d = stat.get("change_5d")
        sealed = stat.get("sealed")
        streak = row.get("streak") or 1

        # 缺数据计数（5 日涨幅 / 封板判定缺失的）
        if change_5d is None or sealed is None:
            missing += 1
            continue

        # ---- ② 近 5 日累计涨幅 > 30% ----
        if change_5d <= SEALED_GAIN_MIN:
            continue
        passed_gain += 1

        # ---- ③ T 日收盘封板 ----
        if sealed is not True:
            continue
        passed_close += 1

        board_name = stock_boards.get(code) or ""
        board = (board_index.get(board_name) if board_name else None) or {}
        price = row.get("price") or stat.get("close")
        pick = _make_pick_row(row, stat, stat.get("change_3d"), board, board_name, price)
        dual.append(pick)

        # ---- ④ 连板 ≥ 2（仅三条件） ----
        if streak >= SEALED_STREAK_MIN:
            triple.append(pick)

    funnel["sealed_gain"] = passed_gain
    funnel["sealed_close"] = len(dual)
    funnel["sealed_streak"] = len(triple)
    funnel["sealed_missing"] = missing

    sort_key = lambda r: (  # noqa: E731 - 就地排序键
        -(r.get("change_5d") or 0.0),
        -(r.get("streak") or 0),
        r["code"],
    )
    dual.sort(key=sort_key)
    triple.sort(key=sort_key)
    return dual, triple


def _build_picks_combo(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    方案六（2026-11-25 新增）：四条件 · 加速封板口径（盘中可执行版）。

      ① 当日开盘涨幅 > 3%              -> t_open_chg > COMBO_OPEN_CHG_MIN（严格大于）
      ② 近 5 日累计涨幅 > +30%         -> change_5d > COMBO_GAIN_MIN（严格大于）
      ③ 连板数 ≥ 2                     -> streak >= COMBO_STREAK_MIN
      ④ 收盘价偏离 5 日均线 15%~20%    -> COMBO_MA5_GAP_LOW <= ma5_gap < COMBO_MA5_GAP_HIGH
      ⑤ T 日收盘封板（收盘 = 最高）    -> sealed is True（打板能成交的前提）

    回测口径（`s61_final_combo.py`，2026-09-01~11-23 共 54 个交易日、12964 条
    「五日内涨停」候选）：触板候选 173 个（51 天），其中真封板 154 个，
    封板率 89.0%；封板后次日（T+1 开盘卖）胜率 66.9%、均 +3.66%、中位 +4.70%。
    是本项目所有已测口径里期望最高的一组。

    与其它方案一样：任一环节缺数据（t_open_chg / change_5d / ma5_gap / sealed
    为 None）一律不入选；板块仅随行带出参考，不参与判定。
    """
    picks: list[dict[str, Any]] = []
    n_open = n_gain = n_streak = n_gap = 0
    missing = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}
        t_open_chg = stat.get("t_open_chg")
        change_5d = stat.get("change_5d")
        ma5_gap = stat.get("ma5_gap")
        sealed = stat.get("sealed")
        streak = row.get("streak") or 1

        # 任一必需字段缺失 -> 不参与判定
        if t_open_chg is None or change_5d is None or ma5_gap is None or sealed is None:
            missing += 1
            continue

        # ---- ① 当日开盘涨幅 > 3% ----
        if t_open_chg <= COMBO_OPEN_CHG_MIN:
            continue
        n_open += 1

        # ---- ② 近 5 日累计涨幅 > 30% ----
        if change_5d <= COMBO_GAIN_MIN:
            continue
        n_gain += 1

        # ---- ③ 连板 ≥ 2 ----
        if streak < COMBO_STREAK_MIN:
            continue
        n_streak += 1

        # ---- ④ 偏离 5 日均线 15%~20% ----
        if not (COMBO_MA5_GAP_LOW <= ma5_gap < COMBO_MA5_GAP_HIGH):
            continue
        n_gap += 1

        # ---- ⑤ T 日收盘封板 ----
        if sealed is not True:
            continue

        board_name = stock_boards.get(code) or ""
        board = (board_index.get(board_name) if board_name else None) or {}
        price = row.get("price") or stat.get("close")
        picks.append(_make_pick_row(row, stat, stat.get("change_3d"), board, board_name, price))

    funnel["combo_open"] = n_open
    funnel["combo_gain"] = n_gain
    funnel["combo_streak"] = n_streak
    funnel["combo_gap"] = n_gap
    funnel["combo_sealed"] = len(picks)
    funnel["combo_missing"] = missing

    # 排序：5 日涨幅降序 -> 连板降序 -> 代码兜底
    picks.sort(
        key=lambda r: (
            -(r.get("change_5d") or 0.0),
            -(r.get("streak") or 0),
            r["code"],
        )
    )
    return picks


def _build_picks_stable(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
    breadth_pct: float | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    方案七 / 方案八（2026-11-25 新增）：稳定 60%+ 口径 A / B（可执行 · 不要求封板）。

    一次遍历同时产出两组。所有条件都在「T-1 收盘」即可算清，T 日开盘价买入、
    T+1 收盘卖出，全流程 100% 能成交，没有打板买不到的问题。

    基础池（A、B 共用，条件完全相同的部分只实现一次）：
      · days_since_limit_up == 0        -> 筛选日本身涨停（与 streak 起点一致）
      · change_5d > 30%                 -> STABLE_BASE_GAIN_MIN（严格大于）
      · streak >= 2                     -> STABLE_BASE_STREAK_MIN
      · 15% <= ma5_gap < 20%            -> STABLE_BASE_GAP_LOW/HIGH

    方案 A（picks_stable_a）= 基础池 + 连板≥4 + 股价≥10元 + 前一日全市场上涨家数占比≥40%
      -> n=91 / 59 天 / 胜率 70.3% / 均 +4.04% / 中位 +4.63% / 最大回撤 -17.6%（已去前视）
    方案 B（picks_stable_b）= 基础池 + 连板≥3 + 5日涨幅≥40% + 股价≥10元
      -> n=171 / 114 天 / 胜率 66.7% / 均 +3.41% / 中位 +4.55% / 最大回撤 -37.9%

    股价一律用「筛选日收盘价」（= 快照里的 price / 最近一根收盘），买卖双方都能看到。
    前一日大盘上涨家数占比 breadth_pct 由 _build_result 从 universe 快照算出后传入；
    为 None（降级）时方案 A 直接不产出行（宁缺毋滥）。
    缺数据（change_5d / ma5_gap / 收盘价 / streak 缺失）一律不入选。
    """
    a_picks: list[dict[str, Any]] = []
    b_picks: list[dict[str, Any]] = []
    n_today = n_base = 0
    a_pool = 0  # 方案A过了价格门槛、只差大盘门槛的数量（供解释）
    missing = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}

        # ---- 基础前置：筛选日必须涨停 ----
        if row.get("days_since_limit_up") != 0:
            continue
        n_today += 1

        change_5d = stat.get("change_5d")
        ma5_gap = stat.get("ma5_gap")
        close = stat.get("close") if stat.get("close") is not None else row.get("price")
        streak = row.get("streak") or 1
        if change_5d is None or ma5_gap is None or close is None:
            missing += 1
            continue

        # ---- 基础池：5日>30 + 连板≥2 + 偏离15~20 ----
        if change_5d <= STABLE_BASE_GAIN_MIN:
            continue
        if streak < STABLE_BASE_STREAK_MIN:
            continue
        if not (STABLE_BASE_GAP_LOW <= ma5_gap < STABLE_BASE_GAP_HIGH):
            continue
        n_base += 1

        board_name = stock_boards.get(code) or ""
        board = (board_index.get(board_name) if board_name else None) or {}
        pick = _make_pick_row(row, stat, stat.get("change_3d"), board, board_name, close)

        # ---- 方案 B：连板≥3 + 5日≥40 + 股价≥10 ----
        if (
            streak >= STABLE_B_STREAK_MIN
            and change_5d >= STABLE_B_GAIN_MIN
            and close >= STABLE_B_PRICE_MIN
        ):
            b_picks.append(pick)

        # ---- 方案 A：连板≥4 + 股价≥10 + 大盘上涨家数占比≥40% ----
        if streak >= STABLE_A_STREAK_MIN and close >= STABLE_A_PRICE_MIN:
            a_pool += 1
            if breadth_pct is not None and breadth_pct >= STABLE_A_BREADTH_MIN:
                a_picks.append(pick)

    funnel["stable_today"] = n_today
    funnel["stable_base"] = n_base
    funnel["stable_a_pool"] = a_pool
    funnel["stable_a"] = len(a_picks)
    funnel["stable_b"] = len(b_picks)
    funnel["stable_missing"] = missing
    if breadth_pct is not None:
        funnel["stable_breadth"] = _round2(breadth_pct)

    sort_key = lambda r: (  # noqa: E731
        -(r.get("change_5d") or 0.0),
        -(r.get("streak") or 0),
        r["code"],
    )
    a_picks.sort(key=sort_key)
    b_picks.sort(key=sort_key)
    return a_picks, b_picks


def _build_picks_week(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    方案三（2026-11-18 改版：三条件 · 强势加速口径）。

      ① 当日涨停（T-0）              -> days_since_limit_up == 0
      ② 近 5 个交易日累计涨幅 > +30%  -> change_5d > STRONG_GAIN_MIN（严格大于）
      ③ 收盘价偏离 5 日均线 ≥ 15%     -> ma5_gap >= STRONG_MA5_GAP_MIN（含边界）

    为什么换掉原来的「六条件 · 周涨幅温和口径」：在 2026-09-01~11-17 共 50 个
    交易日、12835 条「五日内涨停」候选上回测，原六条件胜率只有 35.4%、
    平均 -1.07%，是全套里最差的一组（其中「成交额>5亿」单独贡献了 -3.5pp 的
    拖累）。同一批样本上，「当日涨停 + 5 日涨幅>30% + 偏离 5 日线≥15%」
    共 271 个信号，次日上涨胜率 64.2%、平均 +2.76%，前后半段分别是
    64.1%(n=145) / 64.3%(n=126)，是全套里唯一前后一致的高胜率组合。

    板块条件故意不再参与：同一轮回测里「板块站在 10 日线上方」的保留组
    胜率 40.5%，反而低于被剔除组的 44.1%，属于负贡献。
    因此本函数不再读 stock_boards / board_index（保留形参仅为兼容调用点
    与既有测试签名），行里的 board_* 字段仍按个股板块映射填充供参考。

    缺数据（change_5d / ma5_gap 为 None）一律不入选，与其余方案一致。
    """
    picks: list[dict[str, Any]] = []
    passed_today = 0
    passed_gain = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}

        # ---- 条件①：当日涨停（T-0）----
        if row.get("days_since_limit_up") != 0:
            continue
        passed_today += 1

        # ---- 条件②：近 5 日累计涨幅 > 30% ----
        change_5d = stat.get("change_5d")
        if change_5d is None or change_5d <= STRONG_GAIN_MIN:
            continue
        passed_gain += 1

        # ---- 条件③：收盘偏离 5 日均线 ≥ 15% ----
        ma5_gap = stat.get("ma5_gap")
        if ma5_gap is None or ma5_gap < STRONG_MA5_GAP_MIN:
            continue

        board_name = stock_boards.get(code) or ""
        board = (board_index.get(board_name) if board_name else None) or {}
        price = row.get("price") or stat.get("close")
        picks.append(_make_pick_row(row, stat, stat.get("change_3d"), board, board_name, price))

    funnel["strong_today"] = passed_today
    funnel["strong_gain"] = passed_gain
    funnel["strong_gap"] = len(picks)
    funnel["strong_missing"] = sum(
        1
        for row in limit_up_items
        if row.get("days_since_limit_up") == 0
        and (
            (klines.get(row["code"]) or {}).get("change_5d") is None
            or (klines.get(row["code"]) or {}).get("ma5_gap") is None
        )
    )
    # 排序：5 日涨幅降序（加速最猛的在最前）-> 偏离度降序 -> 代码兜底保证稳定
    picks.sort(
        key=lambda r: (
            -(r.get("change_5d") or 0.0),
            -(r.get("ma5_gap") or 0.0),
            r["code"],
        )
    )
    return picks


def _build_picks_merged(
    limit_up_items: list[dict[str, Any]],
    klines: dict[str, dict[str, Any]],
    funnel: dict[str, Any],
    stock_boards: dict[str, str],
    board_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    方案九（2026-11-25 新增）：合并池 —— 四个封板/加速口径的并集（按代码去重）。

    与其它方案不同，本池不做「进一步筛选」，而是把下面四套口径的命中结果
    合并成一张表，同一只股票只出现一次，并在行内 `merged_hits` 里标注它同时
    命中了哪几个口径，便于按「共振强度」排序：

      二条件 · 强势封板     change_5d > 30 且 sealed
      三条件 · 封板连板     二条件 且 streak >= 2
      四条件 · 加速封板     t_open_chg > 3 且 change_5d > 30 且 streak >= 2
                            且 15 <= ma5_gap < 20 且 sealed
      三条件 · 强势加速     days_since_limit_up == 0 且 change_5d > 30 且 ma5_gap >= 15

    回测口径（`s75_union_pool.py`，2026-09-01~11-23 共 54 个交易日、12964 条
    「五日内涨停」候选）：四口径分别 341 / 287 / 159 / 270 条，**并集去重 343 条**；
    命中 2 个口径 100 只、3 个 70 只、4 个 158 只、只命中 1 个 15 只。
      并集 T 日收盘买 -> T+1 收盘卖：63.6% / 均 +2.77% / 中位 +3.52%（p<0.0001）
      次日开盘买 -> 当日收盘卖：54.3% / +0.80%（p=0.083）
      次日开盘买 -> T+2 收盘卖：45.2% / -0.40%
    可执行性结论与单池一致：合并池同样是「收盘价口径」的理论强度，
    实盘要看是否能在 T 日封板前买入。

    缺数据一律不计入该口径（其它口径仍可能命中），不静默丢弃整只股票。
    """
    merged: dict[str, dict[str, Any]] = {}
    n_dual = n_triple = n_combo = n_week = 0

    for row in limit_up_items:
        code = row["code"]
        stat = klines.get(code) or {}
        change_5d = stat.get("change_5d")
        ma5_gap = stat.get("ma5_gap")
        sealed = stat.get("sealed")
        t_open_chg = stat.get("t_open_chg")
        streak = row.get("streak") or 1
        days_since = row.get("days_since_limit_up")

        hits: list[str] = []

        # ---- 二条件 · 强势封板 ----
        if change_5d is not None and sealed is not None:
            if change_5d > SEALED_GAIN_MIN and sealed is True:
                hits.append("二条件")
                n_dual += 1
                # ---- 三条件 · 封板连板（在二条件基础上）----
                if streak >= SEALED_STREAK_MIN:
                    hits.append("三条件·封板")
                    n_triple += 1

        # ---- 四条件 · 加速封板 ----
        if (
            t_open_chg is not None
            and change_5d is not None
            and ma5_gap is not None
            and sealed is not None
        ):
            if (
                t_open_chg > COMBO_OPEN_CHG_MIN
                and change_5d > COMBO_GAIN_MIN
                and streak >= COMBO_STREAK_MIN
                and COMBO_MA5_GAP_LOW <= ma5_gap < COMBO_MA5_GAP_HIGH
                and sealed is True
            ):
                hits.append("四条件·加速封板")
                n_combo += 1

        # ---- 三条件 · 强势加速 ----
        if days_since == 0 and change_5d is not None and ma5_gap is not None:
            if change_5d > STRONG_GAIN_MIN and ma5_gap >= STRONG_MA5_GAP_MIN:
                hits.append("三条件·强势加速")
                n_week += 1

        if not hits:
            continue

        board_name = stock_boards.get(code) or ""
        board = (board_index.get(board_name) if board_name else None) or {}
        price = row.get("price") or stat.get("close")
        pick = _make_pick_row(row, stat, stat.get("change_3d"), board, board_name, price)
        pick["merged_hits"] = hits
        pick["merged_hit_count"] = len(hits)
        merged[code] = pick

    funnel["merged_dual"] = n_dual
    funnel["merged_triple"] = n_triple
    funnel["merged_combo"] = n_combo
    funnel["merged_week"] = n_week
    funnel["merged_union"] = len(merged)
    funnel["merged_overlap"] = sum(1 for p in merged.values() if p["merged_hit_count"] == 1)

    picks = list(merged.values())
    # 排序：命中口径数降序（共振最强的在最前）-> 5 日涨幅降序 -> 代码兜底
    picks.sort(
        key=lambda r: (
            -(r.get("merged_hit_count") or 0),
            -(r.get("change_5d") or 0.0),
            r["code"],
        )
    )
    return picks


def _is_anomaly_risk(pick: dict[str, Any]) -> bool:
    return (
        pick.get("anomaly_rule_version") == severe_anomaly.RULE_VERSION
        and pick.get("anomaly_forecast") is True
        and pick.get("anomaly_triggered") is False
        and (pick.get("anomaly_need") or 0) > 0
    )


def _apply_anomaly_filter(
    pool: list[dict[str, Any]],
    removed: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    从单个池里剔除严重异动风险股（2026-11-25 新增）。

    removed 是跨池共享的「已剔除」映射（按代码去重），因为同一只股票可能同时
    命中多个口径，只应在「已剔除」清单里出现一次。
    """
    kept: list[dict[str, Any]] = []
    for pick in pool:
        if _is_anomaly_risk(pick):
            code = pick.get("code")
            if code and code not in removed:
                removed[code] = pick
        else:
            kept.append(pick)
    return kept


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
    picks_week = _build_picks_week(limit_up_items, klines, funnel, stock_boards, board_index)
    picks_dual, picks_triple = _build_picks_sealed(
        limit_up_items, klines, funnel, stock_boards, board_index
    )
    picks_combo = _build_picks_combo(
        limit_up_items, klines, funnel, stock_boards, board_index
    )

    # 当日全市场上涨家数占比（方案A 的择时开关）：直接用 universe 快照的涨跌幅统计。
    # 与回测里的「筛选日 mkt_up」同口径（T-1 = 本扫描的 trade_date）。
    breadth_values = [
        row.get("change_pct")
        for row in universe.values()
        if row.get("change_pct") is not None
    ]
    breadth_pct = (
        sum(1 for x in breadth_values if x > 0) / len(breadth_values) * 100.0
        if breadth_values
        else None
    )
    picks_stable_a, picks_stable_b = _build_picks_stable(
        limit_up_items, klines, funnel, stock_boards, board_index, breadth_pct
    )
    picks_merged = _build_picks_merged(
        limit_up_items, klines, funnel, stock_boards, board_index
    )

    anomaly_removed: dict[str, dict[str, Any]] = {}
    picks_week = _apply_anomaly_filter(picks_week, anomaly_removed)
    picks_dual = _apply_anomaly_filter(picks_dual, anomaly_removed)
    picks_triple = _apply_anomaly_filter(picks_triple, anomaly_removed)
    picks_combo = _apply_anomaly_filter(picks_combo, anomaly_removed)
    picks_stable_a = _apply_anomaly_filter(picks_stable_a, anomaly_removed)
    picks_stable_b = _apply_anomaly_filter(picks_stable_b, anomaly_removed)
    picks_merged = _apply_anomaly_filter(picks_merged, anomaly_removed)
    live_ok = [pick for pick in picks if pick.get("board_live_above") is not False]
    live_broken = [pick for pick in picks if pick.get("board_live_above") is False]
    live_ok = _apply_anomaly_filter(live_ok, anomaly_removed)
    anomaly_items = sorted(
        anomaly_removed.values(),
        key=lambda p: (p.get("anomaly_dev10") is None, -(p.get("anomaly_dev10") or 0), p.get("code") or ""),
    )
    triggered_n = sum(1 for p in anomaly_items if p.get("anomaly_triggered") is True)
    forecast_n = sum(
        1 for p in anomaly_items
        if p.get("anomaly_triggered") is not True and p.get("anomaly_forecast") is True
    )
    funnel["anomaly_triggered"] = triggered_n
    funnel["anomaly_forecast"] = forecast_n
    funnel["anomaly_excluded"] = len(anomaly_items)

    # 方案一按「板块今天盘中是否已破位」把入选股分成两组：
    # 右边那组不是被删除，而是单独挂出来提醒 —— 它们昨天收盘时确实符合三条件，
    # 但今天所属板块已经跌到 10 日线下面了。直接静默丢掉会让用户以为原来的名单消失。

    groups = _empty_groups()
    groups["picks"]["count"] = len(live_ok)
    groups["picks"]["items"] = live_ok
    groups["picks_live_broken"]["count"] = len(live_broken)
    groups["picks_live_broken"]["items"] = live_broken
    groups["picks_week"]["count"] = len(picks_week)
    groups["picks_week"]["items"] = picks_week
    groups["picks_dual"]["count"] = len(picks_dual)
    groups["picks_dual"]["items"] = picks_dual
    groups["picks_triple"]["count"] = len(picks_triple)
    groups["picks_triple"]["items"] = picks_triple
    groups["picks_combo"]["count"] = len(picks_combo)
    groups["picks_combo"]["items"] = picks_combo
    groups["picks_stable_a"]["count"] = len(picks_stable_a)
    groups["picks_stable_a"]["items"] = picks_stable_a
    groups["picks_stable_b"]["count"] = len(picks_stable_b)
    groups["picks_stable_b"]["items"] = picks_stable_b
    groups["picks_merged"]["count"] = len(picks_merged)
    groups["picks_merged"]["items"] = picks_merged
    groups["picks_anomaly"]["count"] = len(anomaly_items)
    groups["picks_anomaly"]["items"] = anomaly_items
    groups["board_ref"]["count"] = len(boards)
    groups["board_ref"]["items"] = boards
    groups["board_ref"]["scanned"] = boards_scanned

    result: dict[str, Any] = {
        "screen_rule_version": severe_anomaly.RULE_VERSION,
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


def _scan(force: bool = False, intraday: bool = False) -> dict[str, Any]:
    """真正执行一次全量扫描（调用方需已持有 _SCAN_LOCK）。"""
    started = time.monotonic()
    trade_date = _latest_trade_date()
    limit_up_dates = _recent_trade_dates(LIMIT_UP_LOOKBACK)
    previous_day = trade_date
    if intraday:
        trade_date = intraday_screen.now_china().date().isoformat()
        limit_up_dates = [day for day in limit_up_dates if day < trade_date][-(LIMIT_UP_LOOKBACK - 1):] + [trade_date]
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
    live_quotes = None
    quote_times = []
    live_requested = len(universe)
    if intraday:
        if not universe:
            raise RuntimeError("盘中预筛无法取得证券清单，未返回收盘名单冒充实时结果")
        symbols = [row.get("symbol", "") for row in universe.values()]
        live_quotes = intraday_screen.fetch_quotes(symbols + [INDEX_SH, INDEX_SZ, INDEX_CY, INDEX_KC])
        current_universe = {}
        for code, row in universe.items():
            quote = live_quotes.get(row.get("symbol"))
            if quote:
                current_universe[code] = {**row, **quote}
                quote_times.append(quote["quote_time"])
        if len(current_universe) < max(1, len(universe) * 0.9):
            raise RuntimeError("盘中有效报价覆盖不足90%，无法可靠重算筛选。请稍后重试；不会回退到昨日结果")
        universe = current_universe
        pools[trade_date] = intraday_screen.today_pool(universe, pools, limit_up_dates)
        candidate_codes = {row["code"] for rows in pools.values() for row in rows if row.get("code")}
        candidate_universe = {code: row for code, row in universe.items() if code in candidate_codes}
        sources.append(_source_status("腾讯盘中快照", True, f"{len(universe)}/{live_requested} 只有效，源时间 {min(quote_times)}~{max(quote_times)}"))

    # 第三步：候选股日 K / 板块扫描两路并行（彼此无依赖）
    # 严重异动过滤需要 4 大指数的逐日涨跌幅（个股涨跌幅 − 指数涨跌幅 = 偏离值），
    # 先一次性拉好，再让每只候选股的 K 线计算复用同一份快照。
    try:
        index_changes = _fetch_index_changes()
    except Exception as exc:  # noqa: BLE001 - 指数失败只是让异动字段变 None，不阻断扫描
        print(f"  [Watchlist] 指数涨跌幅获取失败: {exc}")
        index_changes = {}
    sources.append(
        _source_status(
            "指数日K",
            bool(index_changes),
            f"{len(index_changes)}/4 个指数" if index_changes else "失败（严重异动风险将无法判定）",
        )
    )
    if intraday:
        for symbol in [INDEX_SH, INDEX_SZ, INDEX_CY, INDEX_KC]:
            history = {day: change for day, change in index_changes.get(symbol, {}).items() if day < trade_date}
            quote = live_quotes.get(symbol)
            if quote:
                history[trade_date] = quote["change_pct"]
            index_changes[symbol] = history

    klines: dict[str, dict[str, Any]] = {}
    board_result: dict[str, Any] = {"boards": [], "scanned": 0, "ok": False, "index": {}, "all": []}
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="wl-scan") as pool:
        futures = {}
        if candidate_universe:
            if intraday:
                futures[pool.submit(_fetch_klines, candidate_universe, index_changes, live_quotes, trade_date, previous_day)] = "klines"
            else:
                futures[pool.submit(_fetch_klines, candidate_universe, index_changes)] = "klines"
        futures[pool.submit(_fetch_streak_boards, previous_day if intraday else trade_date, INCLUDE_CONCEPTS)] = "boards"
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
    if intraday:
        for board in board_index.values():
            hold = board.get("live_hold_days")
            if board.get("history_date") != previous_day:
                hold = None
            board["above_ma10"] = hold is not None and hold >= BOARD_HOLD_DAYS
            board["above_ma10_live"] = board["above_ma10"]
            board["gap_pct"] = board.get("live_gap_pct")
            board["hold_days"] = hold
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
    result.update(screen_mode="intraday" if intraday else "close", provisional=intraday)
    if intraday:
        result.update(
            as_of=intraday_screen.now_china().isoformat(),
            quote_time_start=min(quote_times), quote_time_end=max(quote_times),
            screening_note="盘中预筛：价格、涨幅、均线和当前封板状态基于本次快照重算，不代表收盘确认；不参与AI次日验证。板块为源端快照推算。",
            live_coverage={"received": len(universe), "requested": live_requested, "candidates": len(candidate_universe), "calculated": len(klines)},
        )
        if candidate_universe and not klines:
            raise RuntimeError("盘中候选股历史序列均不可用，无法重算涨幅和均线，请稍后重试")
        return result

    # 次日验证钩子：今天这份快照的 change_pct 就是「昨日选股」的次日涨跌。
    # 验证失败绝不能影响扫描产物本身，所以整段吞掉只打日志。
    try:
        from services import ai_pick_service

        current_day = intraday_screen.now_china().date().isoformat()
        validated = ai_pick_service.auto_validate(trade_date, universe) if trade_date == current_day and _is_settled(current_day) else 0
        if validated:
            print(f"  [AiPick] 已验证 {validated} 个批次的次日表现")
    except Exception as exc:  # noqa: BLE001
        print(f"  [AiPick] 次日验证跳过: {exc}")

    return result


def build_watchlist(force: bool = False, mode: str = "close") -> dict[str, Any]:
    """
    盘后自选筛选主入口。

    force=True 绕过内存与磁盘缓存，强制重扫（约 40~50 秒）。
    默认按最新交易日复用缓存：命中即近零耗时返回。

    并发语义：同一时刻只跑一次扫描，第二个调用者会在 _SCAN_LOCK 上「等待」，
    取得锁后命中刚写入的缓存直接返回，因此既不会重复扫描，也不会拿到不一致数据。
    """
    if intraday_screen.screen_mode(mode, settle=_SETTLE_TIME) == "intraday":
        day = intraday_screen.now_china().date().isoformat()
        with _SCAN_LOCK:
            if intraday_screen.screen_mode(mode, settle=_SETTLE_TIME) != "intraday":
                raise RuntimeError("等待扫描期间已结束盘中时段，请再次刷新获取收盘结果")
            with _CACHE_LOCK:
                cached = _LIVE_CACHE.get("payload")
                if not force and cached and cached.get("trade_date") == day and time.monotonic() - _LIVE_CACHE["at"] < intraday_screen.TTL:
                    return _mark_cache(cached, from_disk=False)
            result = _scan(force=True, intraday=True)
            with _CACHE_LOCK:
                _LIVE_CACHE.update(payload=result, at=time.monotonic())
            return _mark_cache(result, from_cache=False, from_disk=False)
    trade_date = _latest_trade_date()

    if not force:
        with _CACHE_LOCK:
            if (
                _MEM_CACHE.get("payload") is not None
                and _MEM_CACHE["payload"].get("screen_rule_version") == severe_anomaly.RULE_VERSION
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
                        and _MEM_CACHE["payload"].get("screen_rule_version") == severe_anomaly.RULE_VERSION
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
    clone.setdefault("screen_mode", "close")
    clone.setdefault("provisional", False)
    clone["from_cache"] = from_cache
    if from_disk is not None:
        clone["from_disk"] = from_disk
    return clone
