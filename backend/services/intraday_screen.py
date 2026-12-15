import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

import requests

CHINA = timezone(timedelta(hours=8))
TTL = 30


def now_china():
    return datetime.now(CHINA)


def screen_mode(requested="auto", now=None, trading_day=None, settle="15:30"):
    if requested not in ("auto", "intraday", "close"):
        raise ValueError("不支持的筛选模式")
    now = now or now_china()
    now = now.replace(tzinfo=CHINA) if now.tzinfo is None else now.astimezone(CHINA)
    if requested == "close":
        return "close"
    if trading_day is None:
        from trading_calendar import is_trading_day
        trading_day = is_trading_day(now.date())
    try:
        hour, minute = map(int, settle.split(":"))
        end = max(900, hour * 60 + minute)
    except (ValueError, TypeError):
        end = 930
    live = trading_day and 570 <= now.hour * 60 + now.minute < end
    if requested == "intraday" and not live:
        raise ValueError("当前不在盘中预筛时段，请切换收盘筛选")
    return "intraday" if live else "close"


def quote_fresh(timestamp, now=None):
    now = now or now_china()
    try:
        moment = datetime.strptime(timestamp, "%Y%m%d%H%M%S").replace(tzinfo=CHINA)
    except (ValueError, TypeError):
        return False
    if moment.date() != now.date() or moment > now + timedelta(seconds=60):
        return False
    minute = now.hour * 60 + now.minute
    if 690 <= minute < 780:
        return moment >= now.replace(hour=11, minute=27, second=0, microsecond=0)
    if minute >= 900:
        return moment >= now.replace(hour=14, minute=57, second=0, microsecond=0)
    return 0 <= (now - moment).total_seconds() <= 180


def parse_quotes(text, now=None):
    results = {}
    for symbol, raw in re.findall(r'v_((?:sh|sz|bj)\d{6})="([^"]*)"', text):
        values = raw.split("~")
        if len(values) < 40 or not quote_fresh(values[30], now):
            continue
        try:
            price, previous, opening, high, low = [float(values[index]) for index in (3, 4, 5, 33, 34)]
            if not all(math.isfinite(value) and value > 0 for value in (price, previous, opening, high, low)) or not low <= price <= high:
                continue
            results[symbol] = {"symbol": symbol, "code": symbol[2:], "name": values[1], "price": price, "previous": previous,
                               "open": opening, "high": high, "low": low, "change_pct": (price / previous - 1) * 100,
                               "quote_time": values[30], "turnover_rate": float(values[38]) if values[38] else None}
            if len(values) > 47:
                try:
                    upper = float(values[47])
                    if math.isfinite(upper) and previous < upper <= previous * 1.32:
                        results[symbol]["upper_limit"] = upper
                except ValueError:
                    pass
        except (ValueError, IndexError):
            continue
    return results


def fetch_quotes(symbols):
    symbols = sorted(set(symbol for symbol in symbols if re.fullmatch(r"(?:sh|sz|bj)\d{6}", symbol)))
    batches = [symbols[offset:offset + 80] for offset in range(0, len(symbols), 80)]
    def load(batch):
        try:
            response = requests.get("https://qt.gtimg.cn/q=" + ",".join(batch), timeout=12)
            response.raise_for_status()
            return parse_quotes(response.content.decode("gb18030", errors="replace"))
        except requests.RequestException:
            return {}
    results = {}
    with ThreadPoolExecutor(max_workers=8, thread_name_prefix="screen-live") as pool:
        for batch in pool.map(load, batches):
            results.update(batch)
    return results


def at_limit(quote):
    if str(quote.get("name", "")).startswith(("N", "C")):
        return False
    if quote.get("upper_limit"):
        return abs(quote["price"] - quote["upper_limit"]) < 0.001
    code = quote["code"]
    if code.startswith(("4", "8", "92")):
        rate = 30
    elif code.startswith(("30", "68")):
        rate = 20
    else:
        rate = 5 if "ST" in quote.get("name", "").upper() else 10
    target = (Decimal(str(quote["previous"])) * (1 + Decimal(rate) / 100)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return abs(quote["price"] - float(target)) < 0.001


def today_pool(quotes, pools, dates):
    day = dates[-1]
    old = {item["code"]: item for item in pools.get(day, [])}
    previous = [{item["code"] for item in pools.get(date, [])} for date in dates[:-1]]
    rows = []
    for code, quote in quotes.items():
        if not at_limit(quote):
            continue
        streak = 1
        for codes in reversed(previous):
            if code not in codes:
                break
            streak += 1
        source = old.get(code, {})
        source_streak = source.get("streak")
        if isinstance(source_streak, int) and source_streak > streak:
            streak = source_streak
        rows.append({**source, **quote, "date": day, "streak": streak, "hybk": source.get("hybk", "")})
    return rows


def current_bar(history, quote, day, previous_day=None):
    rows = [bar for bar in history if isinstance(bar, dict) and str(bar.get("day", ""))[:10] < day]
    if not rows or (previous_day and str(rows[-1].get("day", ""))[:10] != previous_day):
        return []
    try:
        previous = float(rows[-1]["close"])
        if abs(previous - quote["previous"]) > max(0.02, quote["previous"] * 0.002):
            return []
    except (ValueError, TypeError, KeyError):
        return []
    return rows + [{"day": day, "close": quote["price"], "open": quote["open"], "high": quote["high"], "low": quote["low"]}]
