import math
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP


RULE_VERSION = "severe-next-session-v2"
BENCHMARKS = {"sh": "sh000002", "sz": "sz399107", "cy": "sz399102", "kc": "sh000688"}


def benchmark_for(code):
    if code.startswith(("300", "301")):
        return BENCHMARKS["cy"]
    if code.startswith(("688", "689")):
        return BENCHMARKS["kc"]
    if code.startswith(("600", "601", "603", "605")):
        return BENCHMARKS["sh"]
    if code.startswith(("000", "001", "002", "003")):
        return BENCHMARKS["sz"]
    return None


def compute_forecast(code, bars, closes, index_changes):
    benchmark = benchmark_for(code)
    result = {
        "anomaly_dev10": None, "anomaly_dev30": None, "anomaly_dev2": None,
        "anomaly_events3": None, "anomaly_triggered": None, "anomaly_forecast": None,
        "anomaly_need": None, "anomaly_trigger_price": None, "anomaly_rule": None,
        "anomaly_benchmark": benchmark, "anomaly_index_assumption": 0.0,
        "anomaly_limit_pct": 20.0 if code.startswith(("30", "68")) else 10.0,
        "anomaly_status": "数据不足，未自动剔除",
        "anomaly_rule_version": RULE_VERSION,
    }
    if not benchmark or not index_changes or len(bars) != len(closes) or len(closes) < 61:
        return result
    dates = [str(bar.get("day", ""))[:10] for bar in bars]
    prices = list(closes)
    if dates != sorted(set(dates)) or any(not isinstance(price, (float, int)) or not math.isfinite(price) or price <= 0 for price in prices):
        return result
    changes = index_changes.get(benchmark) or {}
    expected_dates = sorted(day for day in changes if dates[-61] < day <= dates[-1])
    if expected_dates != dates[-60:]:
        result["anomaly_status"] = "指数缺日或存在停牌，未自动剔除"
        return result
    prices = prices[-61:]
    dates = dates[-61:]
    levels = [1.0]
    for day in dates[1:]:
        change = changes.get(day)
        if not isinstance(change, (float, int)) or not math.isfinite(change) or change <= -100:
            return result
        levels.append(levels[-1] * (1 + change / 100))
    if any(prices[offset] / prices[offset - 1] < 0.69 or prices[offset] / prices[offset - 1] > 1.31 for offset in range(1, len(prices))):
        result["anomaly_status"] = "价格序列疑似除权或无涨跌幅限制，未自动剔除"
        return result

    def deviation(end, count):
        return (prices[end] / prices[end - count] - levels[end] / levels[end - count]) * 100

    def reached(end):
        return any(deviation(end, count) >= threshold - 1e-8 for window, threshold in ((10, 100), (30, 200)) for count in range(1, min(window, end) + 1))

    end = len(prices) - 1
    result.update(anomaly_dev10=round(deviation(end, 10), 4), anomaly_dev30=round(deviation(end, 30), 4), anomaly_dev2=round(deviation(end, 2), 4))
    if reached(end):
        result.update(anomaly_triggered=True, anomaly_forecast=False, anomaly_status="今日已达到累计严重异动线，不按明日新增风险剔除")
        return result
    if any(reached(previous) for previous in range(end - 29, end)):
        result["anomaly_status"] = "近期已达严重异动线，公告重置日期待核验，未自动剔除"
        return result
    candidates = []
    for window, threshold in ((10, 100), (30, 200)):
        for count in range(1, window + 1):
            start = end - count + 1
            target = prices[start] * (threshold / 100 + levels[end] / levels[start])
            candidates.append((target, window, threshold))
    target, window, threshold = min(candidates)
    trigger_price = Decimal(str(round(target, 8))).quantize(Decimal("0.01"), rounding=ROUND_CEILING)
    need = (float(trigger_price) / prices[-1] - 1) * 100
    result.update(
        anomaly_triggered=False, anomaly_need=round(need, 6),
        anomaly_trigger_price=float(trigger_price), anomaly_rule=str(window) + "日内累计偏离+" + str(threshold) + "%",
        anomaly_status="累计偏离预测；次数型严重异动未接公告，不据此自动剔除",
    )
    return apply_limit(result, prices[-1], result["anomaly_limit_pct"])


def apply_limit(result, close, limit_pct):
    result = dict(result, anomaly_limit_pct=limit_pct)
    if result.get("anomaly_trigger_price") is None or result.get("anomaly_triggered") is not False:
        return result
    if not close or not math.isfinite(close) or close <= 0:
        result["anomaly_forecast"] = None
        return result
    limit_price = (Decimal(str(close)) * (1 + Decimal(str(limit_pct)) / 100)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    result["anomaly_forecast"] = close < result["anomaly_trigger_price"] <= float(limit_price)
    return result
