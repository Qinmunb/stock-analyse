"""方案三（三条件 · 强势加速口径）的纯判定逻辑测试。

2026-11-18 改版：原「六条件 · 周涨幅温和口径」整体下线，换成
「当日涨停（T-0）+ 近 5 日累计涨幅 > 30% + 收盘偏离 5 日均线 ≥ 15%」。

只覆盖 _build_picks_week 的过滤/排序/漏斗计数——它是纯函数，
输入全部手工构造，不触网。既有原则「缺数据不入选」逐条验证。
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services import watchlist_service as ws  # noqa: E402


def make_row(
    code: str,
    price: float | None,
    amount: float | None,
    days_since: int = 0,
    streak: int = 1,
) -> dict:
    """构造一条 limit_up_items 候选行（字段与 _build_limit_up_items 输出对齐）。"""
    return {
        "code": code,
        "name": f"股{code}",
        "price": price,
        "change_pct": 10.0,
        "days_since_limit_up": days_since,
        "limit_up_date": "2026-11-17",
        "streak": streak,
        "turnover_rate": 8.0,
        "market_cap": 5e9,
        "amount": amount,
        "limit_up_pct": 10.0,
        "main_inflow": None,
        "limit_up_days": ["2026-11-17"],
        "last_limit_up": "2026-11-17",
        "limit_up_count": 1,
    }


def make_stat(
    change_5d: float | None,
    ma5_gap: float | None,
    close: float | None = 12.0,
    sealed: bool | None = True,
    t_open_chg: float | None = 1.0,
) -> dict:
    return {
        "change_3d": 2.0,
        "change_5d": change_5d,
        "close": close,
        "ma5_hold_3d": True,
        "ma5_gap": ma5_gap,
        "sealed": sealed,
        "t_open_chg": t_open_chg,
    }


BOARD_NAME = "半导体"
BOARDS = {"600001": BOARD_NAME, "600002": BOARD_NAME}
BOARD_INDEX = {
    BOARD_NAME: {
        "code": "881121",
        "name": BOARD_NAME,
        "above_ma10": True,
        "gap_pct": 1.5,
        "hold_days": 3,
        "ma10": 1000.0,
        "change_pct": 0.8,
        "streak": 2,
    }
}


def run(rows, klines, stock_boards=None, board_index=None):
    funnel = ws._empty_funnel()
    picks = ws._build_picks_week(
        rows,
        klines,
        funnel,
        stock_boards if stock_boards is not None else BOARDS,
        board_index if board_index is not None else BOARD_INDEX,
    )
    return picks, funnel


class StrongPicksTests(unittest.TestCase):
    def test_all_conditions_pass(self):
        rows = [make_row("600001", 12.0, 8e8)]
        picks, funnel = run(rows, {"600001": make_stat(45.0, 20.0)})
        self.assertEqual(len(picks), 1)
        self.assertEqual(picks[0]["change_5d"], 45.0)
        self.assertEqual(picks[0]["ma5_gap"], 20.0)
        self.assertEqual(funnel["strong_today"], 1)
        self.assertEqual(funnel["strong_gain"], 1)
        self.assertEqual(funnel["strong_gap"], 1)
        self.assertEqual(funnel["strong_missing"], 0)

    def test_not_limit_up_today_excluded(self):
        # 条件①：days_since_limit_up 必须恰好为 0，T-1 及更早一律不入选
        rows = [make_row("600001", 12.0, 8e8, days_since=1)]
        picks, funnel = run(rows, {"600001": make_stat(45.0, 20.0)})
        self.assertEqual(picks, [])
        self.assertEqual(funnel["strong_today"], 0)

    def test_missing_data_not_picked(self):
        # 既有原则：缺日 K 数据不入选，而不是放行；并计入 strong_missing
        rows = [make_row("600001", 12.0, 8e8)]
        picks, funnel = run(rows, {"600001": make_stat(None, None)})
        self.assertEqual(picks, [])
        self.assertEqual(funnel["strong_today"], 1)
        self.assertEqual(funnel["strong_gain"], 0)
        self.assertEqual(funnel["strong_missing"], 1)

    def test_gain_strictly_above_30(self):
        # ② 严格大于 30：恰好 30.0 淘汰，30.01 入选
        rows = [make_row("600001", 12.0, 8e8), make_row("600002", 12.0, 8e8)]
        klines = {
            "600001": make_stat(30.0, 20.0),
            "600002": make_stat(30.01, 20.0),
        }
        picks, funnel = run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002"])
        self.assertEqual(funnel["strong_gain"], 1)

    def test_ma5_gap_inclusive_boundary(self):
        # ③ 含边界（≥15）：14.99 淘汰，15.0 入选
        rows = [make_row("600001", 12.0, 8e8), make_row("600002", 12.0, 8e8)]
        klines = {
            "600001": make_stat(45.0, 14.99),
            "600002": make_stat(45.0, 15.0),
        }
        picks, funnel = run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002"])
        self.assertEqual(funnel["strong_gap"], 1)

    def test_board_condition_no_longer_required(self):
        # 板块条件已删除：即使板块破位 / 映射缺失，只要三条硬条件满足就入选
        rows = [make_row("600001", 12.0, 8e8)]
        klines = {"600001": make_stat(45.0, 20.0)}
        broken = {BOARD_NAME: dict(BOARD_INDEX[BOARD_NAME], above_ma10=False)}
        picks, _ = run(rows, klines, board_index=broken)
        self.assertEqual(len(picks), 1)

        picks, _ = run(rows, klines, stock_boards={})
        self.assertEqual(len(picks), 1)

    def test_amount_and_price_no_longer_filter(self):
        # 成交额 >5 亿 与 现价 <15 元 都已删除：缺成交额、价格 60 元也照样入选
        rows = [make_row("600001", None, None)]
        picks, _ = run(rows, {"600001": make_stat(45.0, 20.0, close=60.0)})
        self.assertEqual(len(picks), 1)
        self.assertEqual(picks[0]["price"], 60.0)

    def test_sort_change_5d_desc_then_ma5_gap_then_code(self):
        rows = [
            make_row("600001", 12.0, 8e8),
            make_row("600002", 12.0, 8e8),
            make_row("600003", 12.0, 8e8),
        ]
        klines = {
            "600001": make_stat(45.0, 18.0),
            "600002": make_stat(80.0, 16.0),
            "600003": make_stat(45.0, 22.0),
        }
        picks, _ = run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002", "600003", "600001"])


class StatFieldsTests(unittest.TestCase):
    def test_ma5_gap_math(self):
        """ma5_gap =（当日收盘 / 最近 5 个交易日收盘均价 - 1）× 100，含当日那一根。"""

        class FakeResp:
            def __init__(self, bars):
                self._bars = bars

            def raise_for_status(self):
                return None

            def json(self):
                return self._bars

        closes = [9.0, 10.0, 11.0, 12.0, 13.0, 14.0]
        bars = [{"close": str(c)} for c in closes]
        original = ws.requests.get
        ws.requests.get = lambda *a, **kw: FakeResp(bars)
        try:
            stat = ws._fetch_kline_stats("600001")
        finally:
            ws.requests.get = original
        self.assertIsNotNone(stat)
        last5 = closes[-5:]
        expected = (closes[-1] / (sum(last5) / 5) - 1.0) * 100.0
        self.assertAlmostEqual(stat["ma5_gap"], round(expected, 2), places=2)
        # 5 日涨幅：14/9-1 = +55.56%
        self.assertAlmostEqual(stat["change_5d"], round((14.0 / 9.0 - 1) * 100, 2), places=2)


class SealedPicksTests(unittest.TestCase):
    """方案四/五（2026-11-24 新增封板口径）：_build_picks_sealed 的纯判定逻辑。"""

    def _run(self, rows, klines, stock_boards=None, board_index=None):
        funnel = ws._empty_funnel()
        dual, triple = ws._build_picks_sealed(
            rows,
            klines,
            funnel,
            stock_boards if stock_boards is not None else BOARDS,
            board_index if board_index is not None else BOARD_INDEX,
        )
        return dual, triple, funnel

    def test_both_lists_when_conditions_met(self):
        # 5 日涨幅 45% > 30 且封板 → 二条件入选；streak=1 → 三条件不入选
        rows = [make_row("600001", 12.0, 8e8, streak=1)]
        dual, triple, funnel = self._run(
            rows, {"600001": make_stat(45.0, 20.0, sealed=True)}
        )
        self.assertEqual([p["code"] for p in dual], ["600001"])
        self.assertEqual(triple, [])
        self.assertEqual(funnel["sealed_gain"], 1)
        self.assertEqual(funnel["sealed_close"], 1)
        self.assertEqual(funnel["sealed_streak"], 0)
        self.assertEqual(funnel["sealed_missing"], 0)

    def test_streak_at_least_two_goes_triple(self):
        rows = [make_row("600001", 12.0, 8e8, streak=2)]
        dual, triple, funnel = self._run(
            rows, {"600001": make_stat(45.0, 20.0, sealed=True)}
        )
        self.assertEqual([p["code"] for p in dual], ["600001"])
        self.assertEqual([p["code"] for p in triple], ["600001"])
        self.assertEqual(funnel["sealed_streak"], 1)

    def test_gain_strictly_above_30(self):
        # 恰好 30.0 淘汰，30.01 入选
        rows = [make_row("600001", 12.0, 8e8), make_row("600002", 12.0, 8e8)]
        klines = {
            "600001": make_stat(30.0, 20.0, sealed=True),
            "600002": make_stat(30.01, 20.0, sealed=True),
        }
        dual, _, funnel = self._run(rows, klines)
        self.assertEqual([p["code"] for p in dual], ["600002"])
        self.assertEqual(funnel["sealed_gain"], 1)

    def test_not_sealed_excluded(self):
        # sealed=False（未封板）→ 不入二条件
        rows = [make_row("600001", 12.0, 8e8)]
        dual, triple, funnel = self._run(
            rows, {"600001": make_stat(45.0, 20.0, sealed=False)}
        )
        self.assertEqual(dual, [])
        self.assertEqual(triple, [])
        self.assertEqual(funnel["sealed_gain"], 1)
        self.assertEqual(funnel["sealed_close"], 0)

    def test_missing_data_counted(self):
        # change_5d / sealed 缺失 → 不入选且计入 sealed_missing
        rows = [make_row("600001", 12.0, 8e8)]
        dual, _, funnel = self._run(
            rows, {"600001": make_stat(None, None, sealed=None)}
        )
        self.assertEqual(dual, [])
        self.assertEqual(funnel["sealed_missing"], 1)

    def test_days_since_limit_up_not_required(self):
        # 封板口径不额外校验「当日涨停」：days_since=2 但 T 日封板仍入选
        rows = [make_row("600001", 12.0, 8e8, days_since=2)]
        dual, _, _ = self._run(rows, {"600001": make_stat(45.0, 20.0, sealed=True)})
        self.assertEqual(len(dual), 1)

    def test_board_condition_not_required(self):
        rows = [make_row("600001", 12.0, 8e8)]
        klines = {"600001": make_stat(45.0, 20.0, sealed=True)}
        broken = {BOARD_NAME: dict(BOARD_INDEX[BOARD_NAME], above_ma10=False)}
        dual, _, _ = self._run(rows, klines, board_index=broken)
        self.assertEqual(len(dual), 1)
        dual, _, _ = self._run(rows, klines, stock_boards={})
        self.assertEqual(len(dual), 1)

    def test_price_and_amount_no_longer_filter(self):
        rows = [make_row("600001", None, None)]
        dual, _, _ = self._run(rows, {"600001": make_stat(45.0, 20.0, close=60.0, sealed=True)})
        self.assertEqual(len(dual), 1)
        self.assertEqual(dual[0]["price"], 60.0)

    def test_sort_change_5d_desc_then_streak_then_code(self):
        rows = [
            make_row("600001", 12.0, 8e8, streak=2),
            make_row("600002", 12.0, 8e8, streak=3),
            make_row("600003", 12.0, 8e8, streak=1),
        ]
        klines = {
            "600001": make_stat(45.0, 20.0, sealed=True),
            "600002": make_stat(80.0, 20.0, sealed=True),
            "600003": make_stat(45.0, 20.0, sealed=True),
        }
        dual, _, _ = self._run(rows, klines)
        # change_5d 降序：600002(80) 先，再 600001/600003(45) 按 streak 降序 600001(2) > 600003(1)
        self.assertEqual([p["code"] for p in dual], ["600002", "600001", "600003"])


class ComboPicksTests(unittest.TestCase):
    """方案六（2026-11-25 新增四条件 · 加速封板）：_build_picks_combo 的纯判定逻辑。"""

    def _run(self, rows, klines, stock_boards=None, board_index=None):
        funnel = ws._empty_funnel()
        picks = ws._build_picks_combo(
            rows,
            klines,
            funnel,
            stock_boards if stock_boards is not None else BOARDS,
            board_index if board_index is not None else BOARD_INDEX,
        )
        return picks, funnel

    def _stat(self, **kw):
        base = dict(change_5d=45.0, ma5_gap=17.0, sealed=True, t_open_chg=5.0)
        base.update(kw)
        return make_stat(**base)

    def test_all_conditions_pass(self):
        rows = [make_row("600001", 12.0, 8e8, streak=2)]
        picks, funnel = self._run(rows, {"600001": self._stat()})
        self.assertEqual([p["code"] for p in picks], ["600001"])
        self.assertEqual(funnel["combo_open"], 1)
        self.assertEqual(funnel["combo_gain"], 1)
        self.assertEqual(funnel["combo_streak"], 1)
        self.assertEqual(funnel["combo_gap"], 1)
        self.assertEqual(funnel["combo_sealed"], 1)
        self.assertEqual(funnel["combo_missing"], 0)

    def test_open_chg_strictly_above_3(self):
        rows = [make_row("600001", 12.0, 8e8, streak=2), make_row("600002", 12.0, 8e8, streak=2)]
        klines = {
            "600001": self._stat(t_open_chg=3.0),
            "600002": self._stat(t_open_chg=3.01),
        }
        picks, funnel = self._run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002"])
        self.assertEqual(funnel["combo_open"], 1)

    def test_gain_strictly_above_30(self):
        rows = [make_row("600001", 12.0, 8e8, streak=2), make_row("600002", 12.0, 8e8, streak=2)]
        klines = {
            "600001": self._stat(change_5d=30.0),
            "600002": self._stat(change_5d=30.01),
        }
        picks, _ = self._run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002"])

    def test_streak_at_least_two(self):
        rows = [make_row("600001", 12.0, 8e8, streak=1), make_row("600002", 12.0, 8e8, streak=2)]
        klines = {"600001": self._stat(), "600002": self._stat()}
        picks, funnel = self._run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002"])
        self.assertEqual(funnel["combo_streak"], 1)

    def test_ma5_gap_range_inclusive_low_exclusive_high(self):
        # 15.0 入选（含下限），19.99 入选，20.0 淘汰（不含上限），14.99 淘汰
        rows = [make_row(c, 12.0, 8e8, streak=2) for c in ("600001", "600002", "600003", "600004")]
        klines = {
            "600001": self._stat(ma5_gap=15.0),
            "600002": self._stat(ma5_gap=19.99),
            "600003": self._stat(ma5_gap=20.0),
            "600004": self._stat(ma5_gap=14.99),
        }
        picks, funnel = self._run(rows, klines)
        self.assertEqual(sorted(p["code"] for p in picks), ["600001", "600002"])
        self.assertEqual(funnel["combo_gap"], 2)

    def test_not_sealed_excluded(self):
        rows = [make_row("600001", 12.0, 8e8, streak=2)]
        picks, funnel = self._run(rows, {"600001": self._stat(sealed=False)})
        self.assertEqual(picks, [])
        self.assertEqual(funnel["combo_gap"], 1)   # 通过前四步
        self.assertEqual(funnel["combo_sealed"], 0)  # 卡在封板

    def test_missing_data_counted(self):
        rows = [make_row("600001", 12.0, 8e8, streak=2)]
        picks, funnel = self._run(rows, {"600001": self._stat(change_5d=None)})
        self.assertEqual(picks, [])
        self.assertEqual(funnel["combo_missing"], 1)

    def test_board_and_price_not_required(self):
        rows = [make_row("600001", None, None, streak=2)]
        broken = {BOARD_NAME: dict(BOARD_INDEX[BOARD_NAME], above_ma10=False)}
        picks, _ = self._run(
            rows, {"600001": self._stat(close=88.0)}, board_index=broken
        )
        self.assertEqual(len(picks), 1)
        self.assertEqual(picks[0]["price"], 88.0)

    def test_sort_change_5d_desc_then_streak_then_code(self):
        rows = [
            make_row("600001", 12.0, 8e8, streak=2),
            make_row("600002", 12.0, 8e8, streak=3),
            make_row("600003", 12.0, 8e8, streak=1),
        ]
        klines = {
            "600001": self._stat(change_5d=45.0),
            "600002": self._stat(change_5d=80.0),
            "600003": self._stat(change_5d=45.0),
        }
        picks, _ = self._run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002", "600001"])


class StatComboTests(unittest.TestCase):
    def test_t_open_chg_from_last_two_bars(self):
        """t_open_chg = 当日开盘 / 前一日收盘 − 1。"""
        bars = [
            {"open": "9.6", "high": "9.9", "low": "9.5", "close": "9.8"},
            {"open": "9.8", "high": "10.1", "low": "9.7", "close": "10.0"},
            {"open": "10.0", "high": "10.5", "low": "9.9", "close": "10.2"},
            {"open": "10.5", "high": "11.22", "low": "10.4", "close": "11.22"},
        ]

        class FakeResp:
            def raise_for_status(self):
                pass

            def json(self):
                return bars

        orig = ws.requests.get
        ws.requests.get = lambda *a, **k: FakeResp()
        try:
            stat = ws._fetch_kline_stats("600001")
        finally:
            ws.requests.get = orig
        self.assertIsNotNone(stat)
        self.assertTrue(stat["sealed"])
        self.assertAlmostEqual(stat["t_open_chg"], round((10.5 / 10.2 - 1.0) * 100.0, 2), places=6)


class StatSealedTests(unittest.TestCase):
    def test_sealed_and_open_chg_from_last_bar(self):
        """sealed = 收盘==最高；t_open_chg = 当日开盘/前收-1。"""

        class FakeResp:
            def __init__(self, bars):
                self._bars = bars

            def raise_for_status(self):
                return None

            def json(self):
                return self._bars

        # 最后一根：开 13.2 高 14.0 低 13.0 收 14.0（收盘=最高 → 封板）
        bars = [
            {"close": "11.0", "high": "11.2", "open": "10.9"},
            {"close": "12.0", "high": "12.3", "open": "12.1"},
            {"close": "13.0", "high": "13.4", "open": "12.5"},
            {"close": "14.0", "high": "14.0", "open": "13.2"},
        ]
        original = ws.requests.get
        ws.requests.get = lambda *a, **kw: FakeResp(bars)
        try:
            stat = ws._fetch_kline_stats("600001")
        finally:
            ws.requests.get = original
        self.assertIsNotNone(stat)
        self.assertTrue(stat["sealed"])
        # 开盘涨幅：13.2 / 13.0 - 1 = +1.54%
        self.assertAlmostEqual(stat["t_open_chg"], round((13.2 / 13.0 - 1) * 100, 2), places=2)

    def test_not_sealed_when_close_below_high(self):
        class FakeResp:
            def __init__(self, bars):
                self._bars = bars

            def raise_for_status(self):
                return None

            def json(self):
                return self._bars

        bars = [
            {"close": "11.0", "high": "11.2", "open": "10.9"},
            {"close": "12.0", "high": "12.3", "open": "12.1"},
            {"close": "13.0", "high": "13.4", "open": "12.5"},
            {"close": "13.5", "high": "14.0", "open": "13.2"},
        ]
        original = ws.requests.get
        ws.requests.get = lambda *a, **kw: FakeResp(bars)
        try:
            stat = ws._fetch_kline_stats("600001")
        finally:
            ws.requests.get = original
        self.assertIsNotNone(stat)
        self.assertFalse(stat["sealed"])


class StablePicksTests(unittest.TestCase):
    """方案七/八（2026-11-25 新增 稳定A / 稳定B）：_build_picks_stable 的纯判定逻辑。"""

    def _run(self, rows, klines, stock_boards=None, board_index=None, breadth=55.0):
        funnel = ws._empty_funnel()
        a, b = ws._build_picks_stable(
            rows,
            klines,
            funnel,
            stock_boards if stock_boards is not None else BOARDS,
            board_index if board_index is not None else BOARD_INDEX,
            breadth,
        )
        return a, b, funnel

    def _stat(self, **kw):
        base = dict(change_5d=45.0, ma5_gap=17.0, close=12.0)
        base.update(kw)
        return make_stat(**base)

    def test_base_requires_today_limit_up(self):
        rows = [make_row("600001", 12.0, 8e8, days_since=1, streak=5)]
        a, b, funnel = self._run(rows, {"600001": self._stat()})
        self.assertEqual(a, [])
        self.assertEqual(b, [])
        self.assertEqual(funnel["stable_today"], 0)

    def test_base_gain_streak_gap(self):
        # 基础池三个条件：5日>30、连板>=2、偏离15~20，任一不过都不进
        rows = [make_row(c, 12.0, 8e8, streak=2) for c in ("600001", "600002", "600003", "600004")]
        klines = {
            "600001": self._stat(change_5d=30.0),   # 恰好 30，不入选（严格大于）
            "600002": self._stat(change_5d=30.01),  # 过
            "600003": self._stat(ma5_gap=20.0),      # 等于上限，不入选（不含）
            "600004": self._stat(ma5_gap=15.0),      # 含下限，过
        }
        a, b, funnel = self._run(rows, klines)
        self.assertEqual(funnel["stable_base"], 2)  # 600002 与 600004 通过基础池
        self.assertEqual(funnel["stable_missing"], 0)

    def test_b_requires_streak3_gain40_price10(self):
        rows = [
            make_row("600001", 12.0, 8e8, streak=3),   # 全部满足 -> B
            make_row("600002", 12.0, 8e8, streak=2),   # 连板不足 -> 非 B
            make_row("600003", 12.0, 8e8, streak=3),   # 5日不足 40 -> 非 B
            make_row("600004", 9.0, 8e8, streak=3),    # 股价 <10 -> 非 B
        ]
        klines = {
            "600001": self._stat(change_5d=45.0, close=12.0),
            "600002": self._stat(change_5d=45.0, close=12.0),
            "600003": self._stat(change_5d=39.9, close=12.0),
            "600004": self._stat(change_5d=45.0, close=9.0),
        }
        a, b, funnel = self._run(rows, klines)
        self.assertEqual([p["code"] for p in b], ["600001"])

    def test_a_requires_streak4_price10_and_breadth40(self):
        rows = [
            make_row("600001", 12.0, 8e8, streak=4),
            make_row("600002", 12.0, 8e8, streak=3),  # 连板不足 4
            make_row("600003", 9.0, 8e8, streak=5),   # 股价 <10
        ]
        klines = {
            "600001": self._stat(change_5d=45.0, close=12.0),
            "600002": self._stat(change_5d=45.0, close=12.0),
            "600003": self._stat(change_5d=45.0, close=9.0),
        }
        a, b, funnel = self._run(rows, klines, breadth=45.0)
        self.assertEqual([p["code"] for p in a], ["600001"])
        # 大盘不弱时 A 通过；大盘弱（<40）时 A 归零
        a2, _, funnel2 = self._run(rows, klines, breadth=35.0)
        self.assertEqual(a2, [])
        self.assertEqual(funnel2["stable_a_pool"], 1)  # 过了价格/连板，只差大盘

    def test_breadth_none_disables_a(self):
        rows = [make_row("600001", 12.0, 8e8, streak=4)]
        a, _, funnel = self._run(
            rows, {"600001": self._stat(change_5d=45.0, close=12.0)}, breadth=None
        )
        self.assertEqual(a, [])

    def test_not_require_sealed(self):
        # 与 combo 的最大区别：稳定口径不要求封板
        rows = [make_row("600001", 12.0, 8e8, streak=3)]
        a, b, _ = self._run(
            rows, {"600001": self._stat(change_5d=45.0, close=12.0, sealed=False)}
        )
        self.assertEqual([p["code"] for p in b], ["600001"])

    def test_missing_data_counted(self):
        rows = [make_row("600001", 12.0, 8e8, streak=4)]
        a, b, funnel = self._run(rows, {"600001": self._stat(change_5d=None)})
        self.assertEqual(a, [])
        self.assertEqual(b, [])
        self.assertEqual(funnel["stable_missing"], 1)

    def test_sort_change_5d_desc_then_streak(self):
        rows = [
            make_row("600001", 12.0, 8e8, streak=3),
            make_row("600002", 12.0, 8e8, streak=3),
        ]
        klines = {
            "600001": self._stat(change_5d=45.0, close=12.0),
            "600002": self._stat(change_5d=60.0, close=12.0),
        }
        _, b, _ = self._run(rows, klines)
        self.assertEqual([p["code"] for p in b], ["600002", "600001"])


class MergedPoolTests(unittest.TestCase):
    """方案九（2026-11-25 新增 合并池 · 四口径并集）：_build_picks_merged 的纯判定逻辑。"""

    def _run(self, rows, klines, stock_boards=None, board_index=None):
        funnel = ws._empty_funnel()
        picks = ws._build_picks_merged(
            rows,
            klines,
            funnel,
            stock_boards if stock_boards is not None else BOARDS,
            board_index if board_index is not None else BOARD_INDEX,
        )
        return picks, funnel

    def _stat(self, **kw):
        base = dict(change_5d=45.0, ma5_gap=17.0, close=12.0, sealed=True, t_open_chg=1.0)
        base.update(kw)
        return make_stat(**base)

    def test_dual_only(self):
        # 5日>30 + 封板，但连板=1、开盘涨幅低、偏离<15 -> 只命中二条件
        rows = [make_row("600001", 12.0, 8e8, days_since=1, streak=1)]
        klines = {"600001": self._stat(change_5d=45.0, ma5_gap=10.0, t_open_chg=0.5)}
        picks, funnel = self._run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600001"])
        self.assertEqual(picks[0]["merged_hits"], ["二条件"])
        self.assertEqual(picks[0]["merged_hit_count"], 1)
        self.assertEqual(funnel["merged_dual"], 1)
        self.assertEqual(funnel["merged_triple"], 0)
        self.assertEqual(funnel["merged_combo"], 0)
        self.assertEqual(funnel["merged_week"], 0)

    def test_dual_and_triple(self):
        # 连板≥2 -> 同时命中 二条件 与 三条件·封板
        rows = [make_row("600001", 12.0, 8e8, days_since=1, streak=2)]
        klines = {"600001": self._stat(change_5d=45.0, ma5_gap=10.0, t_open_chg=0.5)}
        picks, funnel = self._run(rows, klines)
        self.assertEqual(picks[0]["merged_hits"], ["二条件", "三条件·封板"])
        self.assertEqual(funnel["merged_dual"], 1)
        self.assertEqual(funnel["merged_triple"], 1)

    def test_combo_requires_open_gap_streak_sealed(self):
        # 全满足四条件加速封板：开盘>3、5日>30、连板>=2、偏离15~20、封板
        rows = [make_row("600001", 12.0, 8e8, days_since=1, streak=3)]
        klines = {"600001": self._stat(change_5d=45.0, ma5_gap=17.0, t_open_chg=5.0)}
        picks, funnel = self._run(rows, klines)
        self.assertIn("四条件·加速封板", picks[0]["merged_hits"])
        self.assertIn("二条件", picks[0]["merged_hits"])
        self.assertEqual(funnel["merged_combo"], 1)

    def test_combo_rejects_gap_out_of_range(self):
        rows = [make_row("600001", 12.0, 8e8, days_since=1, streak=3)]
        # 偏离 20.0（不含上限）-> 不算四条件，但二条件仍中
        klines = {"600001": self._stat(change_5d=45.0, ma5_gap=20.0, t_open_chg=5.0)}
        picks, funnel = self._run(rows, klines)
        self.assertNotIn("四条件·加速封板", picks[0]["merged_hits"])
        self.assertIn("二条件", picks[0]["merged_hits"])
        self.assertEqual(funnel["merged_combo"], 0)

    def test_week_requires_today_and_gap15(self):
        # 当日涨停 + 5日>30 + 偏离>=15，即使不封板也命中强势加速
        rows = [make_row("600001", 12.0, 8e8, days_since=0, streak=1)]
        klines = {"600001": self._stat(change_5d=45.0, ma5_gap=15.0, sealed=False)}
        picks, funnel = self._run(rows, klines)
        self.assertEqual(picks[0]["merged_hits"], ["三条件·强势加速"])
        self.assertEqual(funnel["merged_week"], 1)
        self.assertEqual(funnel["merged_dual"], 0)

    def test_week_rejects_not_today(self):
        rows = [make_row("600001", 12.0, 8e8, days_since=1, streak=1)]
        klines = {"600001": self._stat(change_5d=45.0, ma5_gap=17.0, sealed=False)}
        picks, funnel = self._run(rows, klines)
        self.assertEqual(picks, [])  # 非当日涨停 -> 不算强势加速；不封板 -> 不算二条件
        self.assertEqual(funnel["merged_week"], 0)

    def test_union_dedup_and_overlap(self):
        # 600001 命中4口径（dual+triple+combo+week），600002 只命中二条件
        rows = [
            make_row("600001", 12.0, 8e8, days_since=0, streak=3),
            make_row("600002", 12.0, 8e8, days_since=1, streak=1),
        ]
        klines = {
            "600001": self._stat(change_5d=45.0, ma5_gap=17.0, t_open_chg=5.0),
            "600002": self._stat(change_5d=45.0, ma5_gap=10.0, t_open_chg=0.5),
        }
        picks, funnel = self._run(rows, klines)
        self.assertEqual(len(picks), 2)          # 去重后 2 只
        self.assertEqual(funnel["merged_union"], 2)
        self.assertEqual(funnel["merged_overlap"], 1)  # 只有 600002 是单口径
        # 600001 命中 4 口径，排在前面
        self.assertEqual(picks[0]["code"], "600001")
        self.assertEqual(picks[0]["merged_hit_count"], 4)
        self.assertEqual(picks[1]["merged_hit_count"], 1)

    def test_sort_by_hit_count_desc(self):
        rows = [
            make_row("600001", 12.0, 8e8, days_since=1, streak=1),  # 1 口径
            make_row("600002", 12.0, 8e8, days_since=1, streak=3),  # 2 口径
        ]
        klines = {
            "600001": self._stat(change_5d=45.0, ma5_gap=10.0, t_open_chg=0.5),
            "600002": self._stat(change_5d=45.0, ma5_gap=10.0, t_open_chg=0.5),
        }
        picks, _ = self._run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002", "600001"])


class UniverseAmountTests(unittest.TestCase):
    def test_empty_funnel_contains_strong_keys(self):
        funnel = ws._empty_funnel()
        for key in ("strong_today", "strong_gain", "strong_gap", "strong_missing"):
            self.assertIn(key, funnel)
        for key in ("week_band", "week_board", "week_price", "week_amount"):
            self.assertNotIn(key, funnel)

    def test_empty_funnel_contains_sealed_keys_and_drops_ma5(self):
        funnel = ws._empty_funnel()
        for key in ("sealed_gain", "sealed_close", "sealed_streak", "sealed_missing"):
            self.assertIn(key, funnel)
        for gone in ("ma5_hold", "price_cap"):
            self.assertNotIn(gone, funnel)

    def test_empty_groups_contains_new_and_no_ma5(self):
        groups = ws._empty_groups()
        self.assertIn("picks_week", groups)
        self.assertIn("picks_dual", groups)
        self.assertIn("picks_triple", groups)
        self.assertIn("picks_combo", groups)
        self.assertNotIn("picks_ma5", groups)
        self.assertEqual(groups["picks_dual"]["count"], 0)
        self.assertIn("二条件", groups["picks_dual"]["label"])
        self.assertIn("三条件", groups["picks_triple"]["label"])
        self.assertIn("强势加速", groups["picks_week"]["label"])
        self.assertIn("加速封板", groups["picks_combo"]["label"])

    def test_empty_funnel_contains_combo_keys(self):
        funnel = ws._empty_funnel()
        for key in ("combo_open", "combo_gain", "combo_streak", "combo_gap",
                    "combo_sealed", "combo_missing"):
            self.assertIn(key, funnel)

    def test_combo_constants(self):
        self.assertEqual(ws.COMBO_GAIN_MIN, 30.0)
        self.assertEqual(ws.COMBO_OPEN_CHG_MIN, 3.0)
        self.assertEqual(ws.COMBO_STREAK_MIN, 2)
        self.assertEqual(ws.COMBO_MA5_GAP_LOW, 15.0)
        self.assertEqual(ws.COMBO_MA5_GAP_HIGH, 20.0)

    def test_sealed_constants(self):
        self.assertEqual(ws.SEALED_GAIN_MIN, 30.0)
        self.assertEqual(ws.SEALED_STREAK_MIN, 2)
        self.assertFalse(hasattr(ws, "_build_picks_ma5"), "_build_picks_ma5 应已删除")

    def test_stable_constants(self):
        self.assertEqual(ws.STABLE_BASE_GAIN_MIN, 30.0)
        self.assertEqual(ws.STABLE_BASE_STREAK_MIN, 2)
        self.assertEqual(ws.STABLE_BASE_GAP_LOW, 15.0)
        self.assertEqual(ws.STABLE_BASE_GAP_HIGH, 20.0)
        self.assertEqual(ws.STABLE_A_STREAK_MIN, 4)
        self.assertEqual(ws.STABLE_A_PRICE_MIN, 10.0)
        self.assertEqual(ws.STABLE_A_BREADTH_MIN, 40.0)
        self.assertEqual(ws.STABLE_B_STREAK_MIN, 3)
        self.assertEqual(ws.STABLE_B_PRICE_MIN, 10.0)
        self.assertEqual(ws.STABLE_B_GAIN_MIN, 40.0)

    def test_empty_groups_contains_stable(self):
        groups = ws._empty_groups()
        self.assertIn("picks_stable_a", groups)
        self.assertIn("picks_stable_b", groups)
        self.assertIn("稳定A", groups["picks_stable_a"]["label"])
        self.assertIn("稳定B", groups["picks_stable_b"]["label"])

    def test_empty_funnel_contains_stable_keys(self):
        funnel = ws._empty_funnel()
        for key in ("stable_today", "stable_base", "stable_a_pool", "stable_a",
                    "stable_b", "stable_missing", "stable_breadth"):
            self.assertIn(key, funnel)

    def test_week_constants_replaced_by_strong(self):
        self.assertEqual(ws.STRONG_GAIN_MIN, 30.0)
        self.assertEqual(ws.STRONG_MA5_GAP_MIN, 15.0)
        for gone in ("WEEK_GAIN_CAP", "WEEK_DROP_LIMIT", "WEEK_PRICE_CAP", "WEEK_AMOUNT_MIN"):
            self.assertFalse(hasattr(ws, gone), f"{gone} 应已删除")

    def test_empty_groups_contains_merged(self):
        groups = ws._empty_groups()
        self.assertIn("picks_merged", groups)
        self.assertIn("合并池", groups["picks_merged"]["label"])
        self.assertEqual(groups["picks_merged"]["count"], 0)

    def test_empty_funnel_contains_merged_keys(self):
        funnel = ws._empty_funnel()
        for key in ("merged_dual", "merged_triple", "merged_combo",
                    "merged_week", "merged_union", "merged_overlap"):
            self.assertIn(key, funnel)


if __name__ == "__main__":
    unittest.main()
