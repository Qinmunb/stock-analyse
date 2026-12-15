# -*- coding: utf-8 -*-
"""
盘中市场数据服务 (market_service)

为「盘中板块监测」与「AI 综合分析」提供统一的实时市场数据。所有数据源
均在本机实测可用，并按可用性自动降级：

  指数      腾讯 qt.gtimg.cn                    实时行情（GBK），解析锚定时间戳字段
  板块      东方财富 clist（push2 / push2delay）涨跌幅 + 主力净流入 + 涨跌家数 + 领涨股
  板块兜底  新浪 newSinaHy.php / newFLJK.php     涨跌幅 + 成交额 + 领涨股
  情绪池    东方财富 push2ex                    涨停 / 跌停 / 炸板 / 强势股家数
  市场宽度  东方财富全市场快照（56 页并行）       上涨/下跌/平盘/停牌 + 涨跌分布
  个股      东方财富 clist                     涨跌榜、板块成分股

重要实测结论（决定降级策略）：
  * push2.eastmoney.com 在部分网络被远端重置（UND_ERR_SOCKET），
    push2delay.eastmoney.com 可正常返回同样结构的完整数据；
    因此按 host 轮换并记住本次会话可用的 host。
  * clist 单页上限 100 条，全市场约 5600 只 -> 56 页。

设计约束：
  * 任一数据源失败只影响自身字段，其余部分照常返回；
  * 返回值带 as_of / sources，前端必须能显示数据时间与失败状态；
  * 全部结果带 TTL 内存缓存，避免高频轮询打爆上游。
"""

from __future__ import annotations

import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import requests

try:  # 配置项集中在 config.py，缺失时用本模块默认值，保证可独立运行
    from config import (
        MARKET_EASTMONEY_HOSTS,
        MARKET_TTL_BREADTH,
        MARKET_TTL_BOARDS,
        MARKET_TTL_INDICES,
        MARKET_TTL_MOVERS,
        MARKET_TTL_POOLS,
    )
except Exception:  # noqa: BLE001
    MARKET_EASTMONEY_HOSTS = ("push2.eastmoney.com", "push2delay.eastmoney.com")
    MARKET_TTL_INDICES = MARKET_TTL_BOARDS = MARKET_TTL_MOVERS = 20
    MARKET_TTL_POOLS = 60
    MARKET_TTL_BREADTH = 120

CN_TZ = timezone(timedelta(hours=8))

# ============================================================
# 常量
# ============================================================

TENCENT_QUOTE_URL = "https://qt.gtimg.cn/q="
TENCENT_HEADERS = {
    "Referer": "https://finance.qq.com/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
}

EASTMONEY_HOSTS = tuple(MARKET_EASTMONEY_HOSTS)
EASTMONEY_HEADERS = {
    "Referer": "https://quote.eastmoney.com/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
}
EASTMONEY_CLIST_PATH = "/api/qt/clist/get"
EASTMONEY_POOL_BASE = "https://push2ex.eastmoney.com/"
EASTMONEY_POOL_UT = "7eea3edcaed734bea9cbfc24409ed989"

SINA_INDUSTRY_URL = "https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php"
SINA_CONCEPT_URL = "https://vip.stock.finance.sina.com.cn/q/view/newFLJK.php?param=class"
# 新浪行情中心节点接口：按板块代码取成分股（行业 new_* / 概念 gn_* 通用），
# 也是 watchlist_service 全市场快照用的同一接口，这里复用保证降级口径一致。
SINA_NODE_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeData"
)
SINA_HEADERS = {
    "Referer": "https://finance.sina.com.cn/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
}

INDEX_LIST = [
    {"code": "sh000001", "name": "上证指数"},
    {"code": "sz399001", "name": "深证成指"},
    {"code": "sz399006", "name": "创业板指"},
    {"code": "sh000688", "name": "科创50"},
    {"code": "sh000300", "name": "沪深300"},
    {"code": "sh000016", "name": "上证50"},
    {"code": "sz399852", "name": "中证1000"},
]

# 沪深京 A 股全市场（含科创板、创业板、北交所）
MARKET_FS = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048"
BOARD_FS = {"industry": "m:90+t:2", "concept": "m:90+t:3"}

BOARD_FIELDS = (
    "f2,f3,f4,f6,f8,f12,f14,f20,f62,f66,f69,f72,f104,f105,f106,"
    "f124,f128,f136,f140,f207,f208,f222"
)
MOVER_FIELDS = "f2,f3,f12,f14,f20,f62,f8"

# TTL（秒）
TTL_INDICES = MARKET_TTL_INDICES
TTL_BOARDS = MARKET_TTL_BOARDS
TTL_BREADTH = MARKET_TTL_BREADTH
TTL_POOLS = MARKET_TTL_POOLS
TTL_MOVERS = MARKET_TTL_MOVERS
TTL_ALL_BOARDS = 60
# 降级结果（上游不可用时的空值）的缓存时长：既要避免每次轮询重撞超时，
# 又要让上游恢复后尽快自愈，所以取成功 TTL 的一半左右。
TTL_DEGRADED = 15

CLIST_PAGE_SIZE = 100
CLIST_MAX_PAGES = 60
BREADTH_WORKERS = 10

# 单次 HTTP 超时
TIMEOUT = 12.0

# 发往 LLM 的市场上下文上限（字符），防止 prompt 过长
MAX_MARKET_CHARS = 4200


# ============================================================
# 小型工具
# ============================================================

def _to_float(value: Any) -> float:
    """把东方财富的数值或 '-' 统一成 float。

    仅用于“确实有默认语义”的计数/排序场景。行情展示字段请用 _opt_float，
    否则上游缺失会被误读成真实的 0。
    """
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
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if text in ("", "-", "—", "null", "None"):
        return None
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def _opt_int(value: Any) -> int | None:
    """保留「无数据」语义的整数解析：'-' / None -> None。"""
    parsed = _opt_float(value)
    return int(parsed) if parsed is not None else None


def _fmt_epoch_cn(ts: Any) -> str:
    """东方财富 f124（epoch 秒）-> 北京时间字符串。"""
    value = _opt_float(ts)
    if not value or value < 100000000:
        return ""
    try:
        return datetime.fromtimestamp(value, CN_TZ).strftime("%Y-%m-%d %H:%M:%S")
    except (OverflowError, OSError, ValueError):
        return ""


def _now_cn() -> datetime:
    return datetime.now(CN_TZ)


# ------------------------------------------------------------
# TTL 缓存（进程内）
# ------------------------------------------------------------

_CACHE: dict[str, tuple[float, Any]] = {}
_CACHE_LOCK = threading.Lock()


def _cached(key: str, ttl: float, producer: Callable[[], Any]) -> Any:
    """带 TTL 的进程内缓存；producer 抛错时向上传递，由调用方降级。"""
    now = time.monotonic()
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    value = producer()
    with _CACHE_LOCK:
        _CACHE[key] = (time.monotonic(), value)
    return value


def _remember(key: str, value: Any, ttl: float) -> Any:
    """把一次「失败降级」的结果也写进缓存。

    不加这层，上游被重置期间每次轮询都要重新撞超时：接口虽然返回 200，
    用户看到的是每次刷新都卡几秒。降级结果的 TTL 要短于成功值，
    这样上游恢复后能尽快自愈。
    """
    with _CACHE_LOCK:
        _CACHE[key] = (time.monotonic(), value)
    return value


def clear_cache() -> None:
    """清空缓存（测试或手动强制刷新时使用）。"""
    with _CACHE_LOCK:
        _CACHE.clear()


# ------------------------------------------------------------
# 东方财富 host 轮换
# ------------------------------------------------------------

_EM_PREFERRED: dict[str, str | None] = {"host": None}

# 东财熔断器：全 host 失败后的一段时间内直接快速失败，不再付出连接超时代价。
# 起因：本机 2026-11 起 push2/push2delay 被远端重置，每次 overview 都要先撞两次
# 12s 超时才降级到新浪 —— 界面表现为「打开首页转圈 3~7 秒」。
_EM_BREAKER: dict[str, float] = {"down_until": 0.0, "streak": 0.0}
EM_BREAKER_SECONDS = 30.0


def _em_breaker_open() -> bool:
    return time.monotonic() < _EM_BREAKER["down_until"]


def _em_breaker_trip() -> None:
    _EM_BREAKER["down_until"] = time.monotonic() + EM_BREAKER_SECONDS
    _EM_BREAKER["streak"] = _EM_BREAKER["streak"] + 1


def _em_breaker_reset() -> None:
    _EM_BREAKER["down_until"] = 0.0
    _EM_BREAKER["streak"] = 0.0


def _em_host_order() -> list[str]:
    preferred = _EM_PREFERRED["host"]
    if preferred:
        return [preferred] + [h for h in EASTMONEY_HOSTS if h != preferred]
    return list(EASTMONEY_HOSTS)


def em_clist(params: dict[str, Any], timeout: float = TIMEOUT) -> dict[str, Any]:
    """
    调用东方财富 clist 接口，自动在可用 host 之间切换。

    返回原始 JSON dict；全部 host 失败（或处于熔断窗口内）时抛
    requests.RequestException，由调用方降级到新浪。
    成功的 host 会被记住，避免每次轮询都重试已失效的域名。
    """
    if _em_breaker_open():
        raise requests.RequestException(
            f"东方财富接口熔断中（{EM_BREAKER_SECONDS:.0f}s 内不再重试）"
        )

    last_error: Exception | None = None
    for host in _em_host_order():
        url = f"https://{host}{EASTMONEY_CLIST_PATH}"
        try:
            resp = requests.get(url, params=params, headers=EASTMONEY_HEADERS, timeout=timeout)
            resp.raise_for_status()
            data = resp.json()
            if not isinstance(data, dict) or data.get("rc") not in (0, None):
                raise ValueError(f"clist 返回异常 rc={data.get('rc') if isinstance(data, dict) else '?'}")
            _EM_PREFERRED["host"] = host
            _em_breaker_reset()
            return data
        except Exception as exc:  # noqa: BLE001 - 逐 host 降级
            last_error = exc
            if _EM_PREFERRED["host"] == host:
                _EM_PREFERRED["host"] = None
            continue
    _em_breaker_trip()
    raise requests.RequestException(f"东方财富接口全部不可用: {last_error}")


def _clist_rows(
    fs: str,
    fields: str,
    fid: str = "f3",
    po: int = 1,
    page: int = 1,
    pz: int = 50,
    timeout: float = TIMEOUT,
) -> tuple[list[dict[str, Any]], int]:
    """拉取一页 clist，返回 (行列表, 总数)。"""
    data = em_clist(
        {
            "pn": page,
            "pz": pz,
            "po": po,
            "np": 1,
            "fltt": 2,
            "invt": 2,
            "fid": fid,
            "fs": fs,
            "fields": fields,
            "_": int(time.time() * 1000),
        },
        timeout=timeout,
    )
    payload = data.get("data") or {}
    rows = payload.get("diff") or []
    if not isinstance(rows, list):
        rows = []
    return rows, int(payload.get("total") or 0)


# ============================================================
# 指数行情（腾讯）
# ============================================================

def _parse_tencent_indices(text: str) -> list[dict[str, Any]]:
    """
    解析腾讯行情文本。

    字段布局随品种略有差异，因此涨跌相关字段锚定在 14 位时间戳字段之后：
      name=1, price=3, prev_close=4, open=5,
      T=时间戳, T+1=涨跌额, T+2=涨跌幅%, T+3=最高, T+4=最低,
      T+6=成交量(手), T+7=成交额(万元), T+8=换手率%, T+9=市盈率
    解析不到时间戳时退回固定下标 31/32。
    """
    results: list[dict[str, Any]] = []
    for cfg in INDEX_LIST:
        match = re.search(rf'v_{cfg["code"]}="([^"]*)"', text)
        if not match:
            continue
        fields = match.group(1).split("~")
        if len(fields) < 10:
            continue

        price = _opt_float(fields[3])
        prev_close = _opt_float(fields[4])
        open_price = _opt_float(fields[5])

        stamp_idx = next(
            (i for i, f in enumerate(fields) if re.fullmatch(r"\d{14}", f.strip())),
            None,
        )
        if stamp_idx is not None:
            change = _opt_float(fields[stamp_idx + 1]) if len(fields) > stamp_idx + 1 else None
            change_pct = _opt_float(fields[stamp_idx + 2]) if len(fields) > stamp_idx + 2 else None
            high = _opt_float(fields[stamp_idx + 3]) if len(fields) > stamp_idx + 3 else None
            low = _opt_float(fields[stamp_idx + 4]) if len(fields) > stamp_idx + 4 else None
            volume = _opt_float(fields[stamp_idx + 6]) if len(fields) > stamp_idx + 6 else None
            amount_wan = _opt_float(fields[stamp_idx + 7]) if len(fields) > stamp_idx + 7 else None
            turnover_rate = _opt_float(fields[stamp_idx + 8]) if len(fields) > stamp_idx + 8 else None
            raw_stamp = fields[stamp_idx]
            as_of = (
                f"{raw_stamp[0:4]}-{raw_stamp[4:6]}-{raw_stamp[6:8]} "
                f"{raw_stamp[8:10]}:{raw_stamp[10:12]}:{raw_stamp[12:14]}"
            )
        else:
            change = _opt_float(fields[31]) if len(fields) > 32 else None
            change_pct = _opt_float(fields[32]) if len(fields) > 32 else None
            high = low = volume = amount_wan = turnover_rate = None
            as_of = ""

        # 涨跌幅缺失时用价格反推，避免把昨收当涨跌额
        if change_pct is None and price is not None and prev_close:
            change_pct = round((price - prev_close) / prev_close * 100, 2)
        if change is None and price is not None and prev_close:
            change = round(price - prev_close, 2)

        results.append(
            {
                "code": cfg["code"],
                "name": fields[1] or cfg["name"],
                "price": price,
                "prev_close": prev_close,
                "open": open_price,
                "change": change,
                "change_pct": change_pct,
                "high": high,
                "low": low,
                "volume": volume,
                "amount": round(amount_wan * 1e4, 0) if amount_wan else None,  # 万元 -> 元
                "turnover_rate": turnover_rate,
                "as_of": as_of,
            }
        )
    return results


def fetch_indices() -> list[dict[str, Any]]:
    """指数行情。腾讯失败时返回空列表（调用方标记为不可用）。"""

    def producer() -> list[dict[str, Any]]:
        codes = ",".join(item["code"] for item in INDEX_LIST)
        resp = requests.get(
            TENCENT_QUOTE_URL + codes, headers=TENCENT_HEADERS, timeout=TIMEOUT
        )
        resp.raise_for_status()
        resp.encoding = "gbk"
        return _parse_tencent_indices(resp.text)

    try:
        return _cached("indices", TTL_INDICES, producer)
    except Exception as exc:  # noqa: BLE001
        print(f"  [Market] 指数行情获取失败: {exc}")
        return []


# ============================================================
# 板块排行（东方财富 + 新浪兜底）
# ============================================================

def _normalize_board(row: dict[str, Any], board_type: str) -> dict[str, Any]:
    up_count = _opt_int(row.get("f104"))
    down_count = _opt_int(row.get("f105"))
    flat_count = _opt_int(row.get("f106"))
    member_count = _opt_int(row.get("f207"))  # 由新浪字段覆盖时也会再赋值
    return {
        "code": str(row.get("f12") or ""),
        "name": str(row.get("f14") or ""),
        "board_type": board_type,
        "change_pct": _opt_float(row.get("f3")),
        "change": _opt_float(row.get("f4")),
        "index_value": _opt_float(row.get("f2")),
        "turnover": _opt_float(row.get("f6")),
        "turnover_rate": _opt_float(row.get("f8")),
        "market_cap": _opt_float(row.get("f20")),
        "main_inflow": _opt_float(row.get("f62")),
        "huge_inflow": _opt_float(row.get("f66")),
        "huge_inflow_pct": _opt_float(row.get("f69")),
        "up_count": up_count,
        "down_count": down_count,
        "flat_count": flat_count,
        "member_count": member_count,
        "leader_name": str(row.get("f128") or ""),
        "leader_code": str(row.get("f140") or ""),
        "leader_change_pct": _opt_float(row.get("f136")),
        "laggard_name": str(row.get("f207") or ""),
        "laggard_code": str(row.get("f208") or ""),
        "laggard_change_pct": _opt_float(row.get("f222")),
        "as_of": _fmt_epoch_cn(row.get("f124")),
        "source": "eastmoney",
    }


def _sina_boards(board_type: str) -> list[dict[str, Any]]:
    """
    新浪板块兜底：行业 newSinaHy.php / 概念 newFLJK.php?param=class。

    每行 13 个逗号字段：
     0 代码, 1 名称, 2 成分股数, 3 均价, 4 均涨跌额, 5 涨跌幅%,
     6 成交量, 7 成交额, 8 领涨股代码, 9 领涨股涨跌幅, 10 领涨股价格,
     11 领涨股涨跌额, 12 领涨股名称
    """
    url = SINA_INDUSTRY_URL if board_type == "industry" else SINA_CONCEPT_URL
    resp = requests.get(url, headers=SINA_HEADERS, timeout=TIMEOUT)
    resp.raise_for_status()
    text = resp.content.decode("gbk", errors="replace")
    match = re.search(r"=\s*(\{[\s\S]*\})\s*;?\s*$", text.strip())
    if not match:
        raise ValueError("新浪板块返回格式无法解析")
    payload = json.loads(match.group(1))

    boards: list[dict[str, Any]] = []
    for key, value in payload.items():
        parts = str(value).split(",")
        if len(parts) < 13:
            continue
        boards.append(
            {
                "code": str(key),
                "name": parts[1],
                "board_type": board_type,
                "change_pct": _opt_float(parts[5]),
                "change": _opt_float(parts[4]),
                "index_value": _opt_float(parts[3]),
                "turnover": _opt_float(parts[7]),
                "turnover_rate": None,
                "market_cap": None,
                "main_inflow": None,
                "huge_inflow": None,
                "huge_inflow_pct": None,
                "up_count": None,
                "down_count": None,
                "flat_count": None,
                "member_count": _opt_int(parts[2]),
                "leader_name": parts[12],
                "leader_code": parts[8],
                "leader_change_pct": _opt_float(parts[9]),
                "laggard_name": "",
                "laggard_code": "",
                "laggard_change_pct": None,
                "as_of": "",
                "source": "sina",
            }
        )
    if not boards:
        raise ValueError("新浪板块返回为空")
    return boards


def fetch_boards(board_type: str = "industry", use_cache: bool = True) -> list[dict[str, Any]]:
    """
    板块排行（含涨跌幅、主力净流入、涨跌家数、领涨股）。

    东方财富可用时按其完整字段返回；不可用时降级到新浪（字段较少，
    主力净流入为 None，前端需按字段缺失渲染）。
    """
    board_type = board_type if board_type in BOARD_FS else "industry"
    key = f"boards:{board_type}"

    def producer() -> list[dict[str, Any]]:
        rows, _ = _clist_rows(
            fs=BOARD_FS[board_type], fields=BOARD_FIELDS, fid="f3", po=1, pz=CLIST_PAGE_SIZE
        )
        # 行业/概念板块各约 500 个，需要翻页取全量（用于宽度统计与全量搜索）
        all_rows = list(rows)
        total = len(rows)
        page = 2
        while total >= CLIST_PAGE_SIZE and page <= 8:
            try:
                more, count = _clist_rows(
                    fs=BOARD_FS[board_type],
                    fields=BOARD_FIELDS,
                    fid="f3",
                    po=1,
                    pz=CLIST_PAGE_SIZE,
                    page=page,
                )
            except Exception:  # noqa: BLE001
                break
            if not more:
                break
            all_rows.extend(more)
            total = count
            page += 1
        boards = [_normalize_board(row, board_type) for row in all_rows]
        return [b for b in boards if b["code"] and b["name"]]

    try:
        if use_cache:
            return _cached(key, TTL_BOARDS, producer)
        return producer()
    except Exception as exc:  # noqa: BLE001
        print(f"  [Market] 东财板块失败({exc})，降级到新浪")
        try:
            return _cached(f"{key}:sina", TTL_ALL_BOARDS, lambda: _sina_boards(board_type))
        except Exception as sina_exc:  # noqa: BLE001
            print(f"  [Market] 新浪板块同样失败: {sina_exc}")
            return _remember(f"{key}:sina", [], TTL_DEGRADED)


_LEVEL_SUFFIX = re.compile(r"(?:[ⅠⅡⅢⅣⅤⅥ]|[0-9]+级?)$")


def _board_identity(name: str) -> str:
    """
    去掉板块名的层级后缀，用于合并重复板块。

    东方财富行业板块同时包含一级/二级/三级分类，例如「地面兵装Ⅱ」与
    「地面兵装Ⅲ」名称不同但成分完全一致；按去后缀的名称合并可避免
    领涨榜被同一板块的多个层级占满。
    """
    return _LEVEL_SUFFIX.sub("", str(name or "").strip())


def dedupe_boards(boards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """按去掉层级后缀的名称去重，保留先出现（即更优）的那个。"""
    seen: set[str] = set()
    result: list[dict[str, Any]] = []
    for board in boards:
        identity = _board_identity(board.get("name", ""))
        if not identity or identity in seen:
            continue
        seen.add(identity)
        result.append(board)
    return result


def sort_boards(
    boards: list[dict[str, Any]], sort: str = "change", dedupe: bool = True
) -> list[dict[str, Any]]:
    """按涨跌幅或主力净流入排序；缺失资金字段的排在后面。"""
    if sort == "inflow":
        ordered = sorted(
            boards,
            key=lambda b: (b.get("main_inflow") is not None, b.get("main_inflow") or 0.0),
            reverse=True,
        )
    elif sort == "turnover":
        ordered = sorted(
            boards,
            key=lambda b: (b.get("turnover") is not None, b.get("turnover") or 0.0),
            reverse=True,
        )
    else:
        # 缺失涨跌幅的板块排在最后，不能因为 0 而被排到中间。
        ordered = sorted(
            boards,
            key=lambda b: (b.get("change_pct") is not None, b.get("change_pct") or 0.0),
            reverse=True,
        )
    return dedupe_boards(ordered) if dedupe else ordered


# ============================================================
# 市场宽度（全市场快照）
# ============================================================

def _breadth_bucket(change_pct: float) -> str:
    if change_pct <= -7:
        return "跌停附近(<=-7%)"
    if change_pct <= -5:
        return "大跌(-7~-5%)"
    if change_pct < -2:
        return "下跌(-5~-2%)"
    if change_pct < 0:
        return "小跌(-2~0%)"
    if change_pct == 0:
        return "平盘"
    if change_pct < 2:
        return "小涨(0~2%)"
    if change_pct < 5:
        return "上涨(2~5%)"
    if change_pct < 7:
        return "大涨(5~7%)"
    return "涨停附近(>=7%)"


def _snapshot_consistency(
    indices: list[dict[str, Any]],
    boards: list[dict[str, Any]],
) -> tuple[bool, list[str]]:
    """汇总降级状态与缺失的行情字段，供前端显式展示。"""
    missing: list[str] = []
    degraded = False

    for item in indices:
        for field in ("price", "change_pct"):
            if item.get(field) is None:
                missing.append(f"{item.get('name') or item.get('code')}.{field}")
    for board in boards[:10]:
        if board.get("change_pct") is None:
            missing.append(f"{board.get('name') or board.get('code')}.change_pct")
        if board.get("source") == "sina":
            degraded = True

    return degraded, missing[:20]


def fetch_market_breadth() -> dict[str, Any]:
    """
    全市场涨跌分布 + 涨跌家数。

    实现：先取总数，再并行拉取全部页（clist 单页上限 100），
    约 56 页 / 10 线程 / 1~3 秒，结果缓存 120 秒。
    """
    key = "breadth"

    def producer() -> dict[str, Any]:
        head_rows, total = _clist_rows(fs=MARKET_FS, fields="f12,f14,f3", pz=1)
        if not total:
            raise ValueError("无法获取全市场总数")

        pages = min((total + CLIST_PAGE_SIZE - 1) // CLIST_PAGE_SIZE, CLIST_MAX_PAGES)
        up = down = flat = suspended = 0
        limit_up = limit_down = 0
        buckets: dict[str, int] = {}
        scanned = 0
        failed_pages = 0

        def load(page: int) -> list[dict[str, Any]] | None:
            try:
                rows, _ = _clist_rows(fs=MARKET_FS, fields="f3", fid="f3", po=1, pz=CLIST_PAGE_SIZE, page=page)
                return rows
            except Exception:  # noqa: BLE001
                return None

        with ThreadPoolExecutor(max_workers=BREADTH_WORKERS, thread_name_prefix="breadth") as pool:
            for rows in pool.map(load, range(1, pages + 1)):
                if rows is None:
                    failed_pages += 1
                    continue
                for row in rows:
                    value = row.get("f3")
                    scanned += 1
                    if not isinstance(value, (int, float)):
                        suspended += 1
                        continue
                    change = float(value)
                    if change > 0:
                        up += 1
                    elif change < 0:
                        down += 1
                    else:
                        flat += 1
                    if change >= 9.8:
                        limit_up += 1
                    if change <= -9.8:
                        limit_down += 1
                    bucket = _breadth_bucket(change)
                    buckets[bucket] = buckets.get(bucket, 0) + 1

        traded = up + down + flat
        ratio = round(up / traded * 100, 1) if traded else 0.0
        return {
            "total": total,
            "scanned": scanned,
            "complete": failed_pages == 0 and scanned >= total,
            "failed_pages": failed_pages,
            "up": up,
            "down": down,
            "flat": flat,
            "suspended": suspended,
            "limit_up": limit_up,
            "limit_down": limit_down,
            "up_ratio": ratio,
            "buckets": buckets,
            # 快照没有官方时间戳，这里记录抓取时刻（行情本身取最近成交时点）
            "fetched_at": _now_cn().strftime("%Y-%m-%d %H:%M:%S"),
            "source": "eastmoney",
        }

    try:
        return _cached(key, TTL_BREADTH, producer)
    except Exception as exc:  # noqa: BLE001
        print(f"  [Market] 市场宽度获取失败: {exc}")
        return _remember(key, {}, TTL_DEGRADED)


# ============================================================
# 情绪池（涨停 / 跌停 / 炸板 / 强势）
# ============================================================

_POOL_PATHS = {
    "limit_up": "getTopicZTPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=1&sort=fbt:asc&date={date}",
    "limit_down": "getTopicDTPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=1&sort=fund:asc&date={date}",
    "broken": "getTopicZBPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=1&sort=fbt:asc&date={date}",
    "strong": "getTopicQSPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=1&sort=zdp:desc&date={date}",
}


def _pool_date() -> str:
    """优先用指数行情里的交易时间推导日期，避免非交易日查不到池子。"""
    try:
        indices = fetch_indices()
        for item in indices:
            as_of = item.get("as_of") or ""
            if len(as_of) >= 10:
                return as_of[:10].replace("-", "")
    except Exception:  # noqa: BLE001
        pass
    return _now_cn().strftime("%Y%m%d")


def fetch_emotion_pools() -> dict[str, Any]:
    """涨停/跌停/炸板/强势股家数，用于情绪温度与炸板率。"""
    key = "pools"

    def producer() -> dict[str, Any]:
        date = _pool_date()
        result: dict[str, Any] = {
            "trade_date": f"{date[0:4]}-{date[4:6]}-{date[6:8]}" if len(date) == 8 else date,
            "fetched_at": _now_cn().strftime("%Y-%m-%d %H:%M:%S"),
            "source": "eastmoney",
        }

        def load(item: tuple[str, str]) -> tuple[str, int | None]:
            name, path = item
            try:
                resp = requests.get(
                    EASTMONEY_POOL_BASE + path.format(ut=EASTMONEY_POOL_UT, date=date),
                    headers=EASTMONEY_HEADERS,
                    timeout=TIMEOUT,
                )
                resp.raise_for_status()
                payload = resp.json()
                data = payload.get("data") or {}
                return name, int(data.get("tc") or 0)
            except Exception:  # noqa: BLE001 - 单个池子失败只影响自己
                return name, None

        # 四个池子互不依赖，并行取；串行时最坏情况是 4×TIMEOUT。
        with ThreadPoolExecutor(max_workers=len(_POOL_PATHS), thread_name_prefix="pool") as pool:
            for name, value in pool.map(load, list(_POOL_PATHS.items())):
                result[name] = value
        # 炸板率 = 炸板 / (炸板 + 涨停)，衡量封板质量
        if result.get("broken") is not None and result.get("limit_up") is not None:
            denom = result["broken"] + result["limit_up"]
            result["broken_ratio"] = round(result["broken"] / denom * 100, 1) if denom else None
        else:
            result["broken_ratio"] = None
        return result

    try:
        return _cached(key, TTL_POOLS, producer)
    except Exception as exc:  # noqa: BLE001
        print(f"  [Market] 情绪池获取失败: {exc}")
        return _remember(key, {}, TTL_DEGRADED)


# ============================================================
# 个股：涨跌榜 / 板块成分股
# ============================================================

def _normalize_stock(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "code": str(row.get("f12") or ""),
        "name": str(row.get("f14") or ""),
        "price": _opt_float(row.get("f2")),
        "change_pct": _opt_float(row.get("f3")),
        "turnover_rate": _opt_float(row.get("f8")),
        "market_cap": _opt_float(row.get("f20")),
        "main_inflow": _opt_float(row.get("f62")),
        "source": "eastmoney",
    }


def fetch_movers(limit: int = 10) -> dict[str, list[dict[str, Any]]]:
    """沪深京 A 股涨跌幅榜（剔除 ST 与退市整理，避免榜单被极端个例占据）。"""

    def producer() -> dict[str, list[dict[str, Any]]]:
        gainers, _ = _clist_rows(fs=MARKET_FS, fields=MOVER_FIELDS, fid="f3", po=1, pz=limit * 2)
        losers, _ = _clist_rows(fs=MARKET_FS, fields=MOVER_FIELDS, fid="f3", po=0, pz=limit * 2)

        def clean(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
            out = []
            for row in rows:
                stock = _normalize_stock(row)
                name = stock["name"]
                if not stock["code"] or not name:
                    continue
                if name.startswith(("ST", "*ST", "N", "C")) or name.startswith("退"):
                    continue
                out.append(stock)
            return out

        return {"gainers": clean(gainers)[:limit], "losers": clean(losers)[:limit]}

    try:
        return _cached("movers", TTL_MOVERS, producer)
    except Exception as exc:  # noqa: BLE001
        print(f"  [Market] 涨跌榜获取失败: {exc}")
        return _remember("movers", {"gainers": [], "losers": []}, TTL_DEGRADED)


def fetch_board_stocks(board_code: str, limit: int = 20) -> list[dict[str, Any]]:
    """板块成分股（按涨跌幅降序）。

    board_code 有两种来源：
      - 东方财富 BK1592（主源）：走东财 clist 的 b:{code}；
      - 新浪降级源 new_glql（行业）/ gn_hwqc（概念）：东财板块接口不通时，
        排行榜整个来自新浪，代码自然是新浪格式 —— 之前只认 BK 导致降级期间
        点开任何板块都报「板块代码格式不正确」，这里把新浪代码也接住。
    """
    code = str(board_code or "").strip()
    upper = code.upper()
    if re.fullmatch(r"BK\d{4}", upper):
        em_code = upper

        def producer() -> list[dict[str, Any]]:
            rows, _ = _clist_rows(
                fs=f"b:{em_code}", fields=MOVER_FIELDS, fid="f3", po=1, pz=min(limit, CLIST_PAGE_SIZE)
            )
            return [_normalize_stock(row) for row in rows if row.get("f12")]

        return _cached(f"board_stocks:{em_code}:{limit}", TTL_MOVERS, producer)

    # 新浪代码统一小写前缀（new_ 行业 / gn_ 概念），不要 upper() 破坏它
    if re.fullmatch(r"[a-z]{2,4}_[A-Za-z0-9]+", code):
        sina_code = code

        def producer() -> list[dict[str, Any]]:
            return _sina_board_stocks(sina_code, limit)

        return _cached(f"board_stocks:sina:{sina_code}:{limit}", TTL_MOVERS, producer)

    raise ValueError(f"板块代码格式不正确: {board_code}")


def _sina_board_stocks(code: str, limit: int) -> list[dict[str, Any]]:
    """新浪板块成分股，字段与 _normalize_stock 的输出口径对齐。

    新浪返回数值大多是字符串（mktcap 单位为万元），这里统一转成
    东财同名字段的单位（元），前端无需区分来源。
    """
    resp = requests.get(
        SINA_NODE_URL,
        params={"page": 1, "num": max(1, min(int(limit), 100)), "sort": "changepercent", "asc": 0, "node": code},
        headers=SINA_HEADERS,
        timeout=TIMEOUT,
    )
    resp.raise_for_status()
    try:
        rows = json.loads(resp.text)
    except ValueError as exc:
        raise ValueError(f"新浪板块成分股返回无法解析: {code}") from exc
    if rows is None:
        return []
    if not isinstance(rows, list):
        raise ValueError(f"新浪板块成分股返回异常: {code}")

    stocks: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict) or not row.get("code"):
            continue
        cap = _opt_float(row.get("mktcap"))
        stocks.append(
            {
                "code": str(row.get("code") or ""),
                "name": str(row.get("name") or ""),
                "price": _opt_float(row.get("trade")),
                "change_pct": _opt_float(row.get("changepercent")),
                "turnover_rate": _opt_float(row.get("turnoverratio")),
                "market_cap": cap * 10000 if cap is not None else None,
                "main_inflow": None,
                "source": "sina",
            }
        )
    return stocks


# ============================================================
# 汇总：给 AI 的市场上下文
# ============================================================

def _source_status(name: str, ok: bool, detail: str = "") -> dict[str, Any]:
    return {"name": name, "ok": ok, "detail": detail}


def build_market_context(include_breadth: bool = True) -> dict[str, Any]:
    """
    汇总实时市场数据，供 AI 综合分析使用。

    include_breadth=False 时跳过全市场快照（较慢），用于对延迟敏感的场景。
    返回结构固定，任何字段缺失都表示为 None / 空列表，并附带 sources 状态。
    """
    sources: list[dict[str, Any]] = []

    # 六路数据源互相独立，串行跑等于把各自延迟相加（冷启动 3~7s）。
    # 这里并行取，总耗时收敛到最慢那一路；每路内部已有 TTL 缓存与降级。
    tasks: dict[str, Callable[[], Any]] = {
        "indices": fetch_indices,
        "industry": lambda: fetch_boards("industry"),
        "concept": lambda: fetch_boards("concept"),
        "pools": fetch_emotion_pools,
        "movers": lambda: fetch_movers(10),
    }
    if include_breadth:
        tasks["breadth"] = fetch_market_breadth

    results: dict[str, Any] = {}
    with ThreadPoolExecutor(max_workers=len(tasks), thread_name_prefix="mkt") as pool:
        futures = {name: pool.submit(fn) for name, fn in tasks.items()}

        def take(name: str, default: Any) -> Any:
            try:
                return futures[name].result()
            except Exception as exc:  # noqa: BLE001 - 单路失败不影响其余
                print(f"  [Market] {name} 汇总失败: {exc}")
                return default

        indices = take("indices", [])
        industry = take("industry", [])
        concept = take("concept", [])
        pools = take("pools", {})
        movers = take("movers", {"gainers": [], "losers": []})
        breadth = take("breadth", {}) if include_breadth else {}

    sources.append(_source_status("腾讯指数行情", bool(indices), f"{len(indices)} 个指数"))

    board_source = (industry[0]["source"] if industry else (concept[0]["source"] if concept else ""))
    sources.append(
        _source_status(
            "东方财富板块排行" if board_source == "eastmoney" else "新浪板块排行（降级）",
            bool(industry or concept),
            f"行业 {len(industry)} / 概念 {len(concept)}",
        )
    )

    sources.append(_source_status("东财情绪池", bool(pools.get("trade_date")), f"交易日 {pools.get('trade_date') or '-'}"))

    got_movers = bool(movers["gainers"] or movers["losers"])
    sources.append(_source_status("东财涨跌榜", got_movers, f"涨 {len(movers['gainers'])} / 跌 {len(movers['losers'])}"))

    if include_breadth:
        sources.append(
            _source_status(
                "全市场宽度",
                bool(breadth),
                f"扫描 {breadth.get('scanned', 0)}/{breadth.get('total', 0)} 只"
                + ("" if breadth.get("complete", True) else "（部分页面失败，为近似值）"),
            )
        )

    by_change = sort_boards(industry, "change")
    by_inflow = sort_boards(industry, "inflow")
    concept_by_change = sort_boards(concept, "change")

    as_of_candidates = [i.get("as_of") for i in indices if i.get("as_of")]
    as_of_candidates += [b.get("as_of") for b in industry[:1] if b.get("as_of")]
    as_of = max(as_of_candidates) if as_of_candidates else _now_cn().strftime("%Y-%m-%d %H:%M:%S")
    degraded, missing_fields = _snapshot_consistency(indices, industry)

    return {
        "as_of": as_of,
        "degraded": degraded,
        "missing_fields": missing_fields,
        "indices": indices,
        "breadth": breadth or None,
        "emotion": pools or None,
        "top_industry_boards": by_change[:10],
        "bottom_industry_boards": by_change[-5:][::-1] if len(by_change) > 5 else [],
        "top_concept_boards": concept_by_change[:10],
        "top_inflow_boards": [b for b in by_inflow[:8] if b.get("main_inflow") is not None],
        "top_outflow_boards": [
            b for b in sorted(
                [x for x in industry if x.get("main_inflow") is not None],
                key=lambda b: b["main_inflow"],
            )[:5]
        ],
        "gainers": movers["gainers"],
        "losers": movers["losers"],
        "sources": sources,
    }


def compact_market_context(context: dict[str, Any], max_chars: int = MAX_MARKET_CHARS) -> str:
    """
    把市场上下文压缩成适合放进 prompt 的精简 JSON。

    只保留 AI 判断真正需要的字段，并受 max_chars 限制，避免挤占新闻的 token 预算。
    """
    if not context:
        return "{}"

    def board_brief(board: dict[str, Any]) -> dict[str, Any]:
        brief: dict[str, Any] = {
            "板块": board.get("name"),
            "涨跌幅": board.get("change_pct"),
        }
        if board.get("main_inflow") is not None:
            brief["主力净流入亿"] = round(board["main_inflow"] / 1e8, 2)
        if board.get("up_count") is not None:
            brief["涨跌家数"] = f"{board.get('up_count')}涨/{board.get('down_count')}跌"
        if board.get("leader_name"):
            brief["领涨股"] = f"{board['leader_name']} {board.get('leader_change_pct')}%"
        return brief

    def stock_brief(stock: dict[str, Any]) -> dict[str, Any]:
        return {
            "名称": stock.get("name"),
            "代码": stock.get("code"),
            "涨跌幅": stock.get("change_pct"),
            "换手率": stock.get("turnover_rate"),
        }

    breadth = context.get("breadth") or {}
    emotion = context.get("emotion") or {}

    payload: dict[str, Any] = {
        "数据时间": context.get("as_of"),
        "数据完整性": {
            "是否降级": bool(context.get("degraded")),
            "缺失字段": context.get("missing_fields") or [],
            "说明": "null 表示上游未提供，不是 0；不得把 null 解读为平盘或零成交。",
        },
        "指数": [
            {
                "名称": item.get("name"),
                "点位": item.get("price"),
                "涨跌幅": item.get("change_pct"),
                **({"成交额亿": round(item["amount"] / 1e8, 1)} if item.get("amount") else {}),
            }
            for item in (context.get("indices") or [])
        ],
        "市场宽度": (
            {
                "上涨": breadth.get("up"),
                "下跌": breadth.get("down"),
                "平盘": breadth.get("flat"),
                "停牌": breadth.get("suspended"),
                "上涨占比": breadth.get("up_ratio"),
                "涨跌分布": breadth.get("buckets"),
                "样本完整": breadth.get("complete"),
            }
            if breadth
            else None
        ),
        "情绪温度": (
            {
                "涨停": emotion.get("limit_up"),
                "跌停": emotion.get("limit_down"),
                "炸板": emotion.get("broken"),
                "炸板率": emotion.get("broken_ratio"),
                "强势股": emotion.get("strong"),
            }
            if emotion
            else None
        ),
        "领涨行业板块": [board_brief(b) for b in (context.get("top_industry_boards") or [])],
        "领跌行业板块": [board_brief(b) for b in (context.get("bottom_industry_boards") or [])],
        "领涨概念板块": [board_brief(b) for b in (context.get("top_concept_boards") or [])],
        "主力净流入前列": [board_brief(b) for b in (context.get("top_inflow_boards") or [])],
        "主力净流出前列": [board_brief(b) for b in (context.get("top_outflow_boards") or [])],
        "涨幅榜": [stock_brief(s) for s in (context.get("gainers") or [])],
        "跌幅榜": [stock_brief(s) for s in (context.get("losers") or [])],
        "数据源状态": [
            {"源": s.get("name"), "可用": s.get("ok"), "说明": s.get("detail")}
            for s in (context.get("sources") or [])
        ],
    }

    text = json.dumps(payload, ensure_ascii=False, default=str)
    if len(text) <= max_chars:
        return text

    # 超长时按优先级裁剪：先砍分布明细与涨跌榜，再砍尾部板块列表
    payload["市场宽度"] = {
        k: v for k, v in (payload.get("市场宽度") or {}).items() if k != "涨跌分布"
    } if payload.get("市场宽度") else None
    payload["涨幅榜"] = (payload.get("涨幅榜") or [])[:5]
    payload["跌幅榜"] = (payload.get("跌幅榜") or [])[:5]
    text = json.dumps(payload, ensure_ascii=False, default=str)
    if len(text) <= max_chars:
        return text

    payload["领涨行业板块"] = (payload.get("领涨行业板块") or [])[:6]
    payload["领涨概念板块"] = (payload.get("领涨概念板块") or [])[:6]
    payload["领跌行业板块"] = (payload.get("领跌行业板块") or [])[:3]
    text = json.dumps(payload, ensure_ascii=False, default=str)
    return text


# ============================================================
# 自测
# ============================================================

if __name__ == "__main__":
    print("=" * 62)
    print("  market_service 自测")
    print("=" * 62)

    t0 = time.time()
    ctx = build_market_context()
    print(f"\n[汇总] 耗时 {time.time() - t0:.2f}s  数据时间 {ctx['as_of']}")

    print("\n[指数]")
    for item in ctx["indices"]:
        amount = f"{item['amount'] / 1e8:.0f}亿" if item.get("amount") else "-"
        price = f"{item['price']:>10.2f}" if item.get("price") is not None else "         —"
        pct = f"{item['change_pct']:>+6.2f}%" if item.get("change_pct") is not None else "      —"
        print(f"  {item['name']:<10} {price}  {pct}  额 {amount}")

    print("\n[领涨行业板块]")
    for board in ctx["top_industry_boards"][:5]:
        inflow = f"{board['main_inflow'] / 1e8:+.2f}亿" if board.get("main_inflow") is not None else "  -"
        pct = f"{board['change_pct']:>+6.2f}%" if board.get("change_pct") is not None else "      —"
        print(
            f"  {board['name']:<12} {pct}  主力 {inflow}"
            f"  涨跌 {board.get('up_count')}/{board.get('down_count')}"
            f"  领涨 {board.get('leader_name')} {board.get('leader_change_pct')}%"
            f"  [{board['source']}]"
        )

    print("\n[领涨概念板块]")
    for board in ctx["top_concept_boards"][:5]:
        pct = f"{board['change_pct']:>+6.2f}%" if board.get("change_pct") is not None else "      —"
        print(f"  {board['name']:<14} {pct}  领涨 {board.get('leader_name')}")

    print(f"\n[市场宽度] {json.dumps(ctx.get('breadth'), ensure_ascii=False)}")
    print(f"\n[情绪温度] {json.dumps(ctx.get('emotion'), ensure_ascii=False)}")

    print("\n[涨幅榜]")
    for stock in ctx["gainers"][:5]:
        pct = f"{stock['change_pct']:>+6.2f}%" if stock.get("change_pct") is not None else "      —"
        print(f"  {stock['name']:<10} {stock['code']}  {pct}")

    print("\n[数据源]")
    for src in ctx["sources"]:
        print(f"  {'OK ' if src['ok'] else 'ERR'} {src['name']} — {src['detail']}")

    print("\n[Prompt 片段]")
    compact = compact_market_context(ctx)
    print(f"  压缩后长度 {len(compact)} 字符")
    print("  " + compact[:600] + " ...")

    if ctx["top_industry_boards"]:
        code = ctx["top_industry_boards"][0]["code"]
        print(f"\n[成分股] {code}")
        for stock in fetch_board_stocks(code, 5):
            print(f"  {stock['name']:<10} {stock['code']}  {stock['change_pct']:>+6.2f}%")
