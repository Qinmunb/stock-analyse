# -*- coding: utf-8 -*-
"""
交易日历模块 - 判断指定日期是否为 A 股交易日
数据源: AkShare tool_trade_date_hist_sina() (新浪财经)
缓存策略: 本地 JSON 文件，7天过期自动刷新
"""

import json
import datetime
from pathlib import Path

from config import TRADING_CALENDAR_CACHE, CACHE_EXPIRE_DAYS

# 模块级缓存，只加载一次
_trading_dates: set = None
_cache_loaded_at: datetime.date = None


def _load_from_akshare() -> set:
    """从 AkShare 获取交易日历，返回 date 字符串的集合 {'2026-06-17', ...}"""
    try:
        import akshare as ak
        df = ak.tool_trade_date_hist_sina()
        if df is not None and not df.empty:
            # 列名通常是 'trade_date'，值是 datetime.date 或 str
            col = df.columns[0]
            dates = set()
            for v in df[col]:
                if isinstance(v, datetime.date):
                    dates.add(v.isoformat())
                elif isinstance(v, datetime.datetime):
                    dates.add(v.date().isoformat())
                else:
                    dates.add(str(v)[:10])  # '2026-06-17' 格式
            return dates
    except Exception as e:
        print(f"[交易日历] AkShare 获取失败: {e}")
    return None


def _save_cache(dates: set):
    """保存交易日集合到本地 JSON"""
    try:
        data = {
            "cached_at": datetime.date.today().isoformat(),
            "dates": sorted(dates),
        }
        TRADING_CALENDAR_CACHE.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    except Exception as e:
        print(f"[交易日历] 缓存写入失败: {e}")


def _load_cache() -> set:
    """从本地 JSON 加载交易日集合，过期返回 None"""
    try:
        if not TRADING_CALENDAR_CACHE.exists():
            return None
        data = json.loads(TRADING_CALENDAR_CACHE.read_text(encoding="utf-8"))
        cached_at = datetime.date.fromisoformat(data["cached_at"])
        age = (datetime.date.today() - cached_at).days
        if age > CACHE_EXPIRE_DAYS:
            return None  # 过期
        return set(data["dates"])
    except Exception as e:
        print(f"[交易日历] 缓存读取失败: {e}")
        return None


def load_trading_dates(force_refresh: bool = False) -> set:
    """
    加载交易日集合（优先用缓存）
    返回: {'2026-06-17', '2026-06-18', ...}
    """
    global _trading_dates, _cache_loaded_at

    today = datetime.date.today()
    if _trading_dates is not None and not force_refresh and _cache_loaded_at == today:
        return _trading_dates  # 今天已加载过，直接返回

    # 先尝试缓存
    if not force_refresh:
        dates = _load_cache()
        if dates is not None:
            _trading_dates = dates
            _cache_loaded_at = today
            return dates

    # 从 AkShare 获取
    dates = _load_from_akshare()
    if dates is not None and len(dates) > 0:
        _save_cache(dates)
        _trading_dates = dates
        _cache_loaded_at = today
        return dates

    # 最终回退：如果缓存里有旧数据就用旧的
    old = _load_cache()
    if old is not None:
        _trading_dates = old
        _cache_loaded_at = today
        return old

    return None


def is_trading_day(date: datetime.date = None) -> bool:
    """
    判断是否为 A 股交易日
    - 优先查交易日历集合
    - 回退：周一至周五即为交易日
    """
    if date is None:
        date = datetime.date.today()

    dates = load_trading_dates()
    if dates is not None:
        return date.isoformat() in dates

    # 回退：周末非交易日
    return date.weekday() < 5  # 0=周一, 6=周日


def next_trading_day(after: datetime.date = None) -> datetime.date:
    """返回下一个交易日（含当天）"""
    if after is None:
        after = datetime.date.today()
    d = after
    for _ in range(30):  # 最多往后找30天，防止死循环
        if is_trading_day(d):
            return d
        d += datetime.timedelta(days=1)
    return after + datetime.timedelta(days=1)  # 兜底


if __name__ == "__main__":
    today = datetime.date.today()
    print(f"今天 ({today.isoformat()}) 是交易日: {is_trading_day(today)}")
    print(f"下一个交易日: {next_trading_day(today)}")
