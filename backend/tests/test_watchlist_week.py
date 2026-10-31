"""方案三（六条件 · 周涨幅温和口径）的纯判定逻辑测试。

只覆盖 _build_picks_week 的过滤/排序/漏斗计数——它是纯函数，
输入全部手工构造，不触网。既有原则「缺数据不入选」逐条验证。
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services import watchlist_service as ws  # noqa: E402


def make_row(code: str, price: float | None, amount: float | None, days_since: int = 1) -> dict:
    """构造一条 limit_up_items 候选行（字段与 _build_limit_up_items 输出对齐）。"""
    return {
        "code": code,
        "name": f"股{code}",
        "price": price,
        "change_pct": 5.0,
        "days_since_limit_up": days_since,
        "limit_up_date": "2026-10-27",
        "streak": 1,
        "turnover_rate": 8.0,
        "market_cap": 5e9,
        "amount": amount,
        "limit_up_pct": 10.0,
        "main_inflow": None,
        "limit_up_days": ["2026-10-27"],
        "last_limit_up": "2026-10-27",
        "limit_up_count": 1,
    }


def make_stat(change_5d: float | None, close: float | None = 12.0) -> dict:
    return {
        "change_3d": 2.0,
        "change_5d": change_5d,
        "close": close,
        "ma5_hold_3d": True,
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


class WeekPicksTests(unittest.TestCase):
    def test_all_conditions_pass(self):
        rows = [make_row("600001", 12.0, 8e8)]
        picks, funnel = run(rows, {"600001": make_stat(10.0)})
        self.assertEqual(len(picks), 1)
        self.assertEqual(picks[0]["change_5d"], 10.0)
        self.assertEqual(picks[0]["amount"], 8e8)
        self.assertEqual(funnel["week_band"], 1)
        self.assertEqual(funnel["week_board"], 1)
        self.assertEqual(funnel["week_price"], 1)
        self.assertEqual(funnel["week_amount"], 1)

    def test_missing_change_5d_not_picked(self):
        # 既有原则：缺日 K 数据不入选，而不是放行
        picks, funnel = run([make_row("600001", 12.0, 8e8)], {"600001": make_stat(None)})
        self.assertEqual(picks, [])
        self.assertEqual(funnel["week_band"], 0)

    def test_week_band_boundaries(self):
        # ②③ 是闭区间 [-15, +30]：边界值入选，越界淘汰
        rows = [make_row("600001", 12.0, 8e8), make_row("600002", 12.0, 8e8)]
        klines = {"600001": make_stat(30.0), "600002": make_stat(30.1)}
        picks, funnel = run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600001"])
        self.assertEqual(funnel["week_band"], 1)

        klines = {"600001": make_stat(-15.0), "600002": make_stat(-15.1)}
        picks, _ = run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600001"])

    def test_board_predicate_reuses_above_ma10(self):
        # 条件④与方案一同谓词：above_ma10 为假 / 板块缺失都不入选
        rows = [make_row("600001", 12.0, 8e8)]
        klines = {"600001": make_stat(5.0)}
        broken = {BOARD_NAME: dict(BOARD_INDEX[BOARD_NAME], above_ma10=False)}
        picks, funnel = run(rows, klines, board_index=broken)
        self.assertEqual(picks, [])
        self.assertEqual(funnel["week_board"], 0)

        picks, _ = run(rows, klines, stock_boards={})
        self.assertEqual(picks, [])

    def test_price_strictly_below_cap(self):
        # ⑤ 严格小于 15：恰好 15.0 淘汰，14.99 入选
        rows = [make_row("600001", 15.0, 8e8), make_row("600002", 14.99, 8e8)]
        klines = {"600001": make_stat(5.0), "600002": make_stat(5.0)}
        picks, funnel = run(rows, klines)
        self.assertEqual([p["code"] for p in picks], ["600002"])
        self.assertEqual(funnel["week_price"], 1)

    def test_price_falls_back_to_kline_close(self):
        # 实时价缺失时退昨收（与方案二同口径）
        rows = [make_row("600001", None, 8e8)]
        picks, _ = run(rows, {"600001": make_stat(5.0, close=13.5)})
        self.assertEqual(len(picks), 1)
        self.assertEqual(picks[0]["price"], 13.5)

    def test_amount_required_and_strictly_above_min(self):
        # ⑥ amount 为 None 不入选；恰好 5e8 淘汰（严格大于）
        rows = [make_row("600001", 12.0, None), make_row("600002", 12.0, 5e8)]
        klines = {"600001": make_stat(5.0), "600002": make_stat(5.0)}
        picks, funnel = run(rows, klines)
        self.assertEqual(picks, [])
        self.assertEqual(funnel["week_price"], 2)
        self.assertEqual(funnel["week_amount"], 0)

    def test_sort_amount_desc_then_days_since_then_code(self):
        rows = [
            make_row("600001", 12.0, 6e8, days_since=0),
            make_row("600002", 12.0, 9e8, days_since=3),
            make_row("600003", 12.0, 6e8, days_since=0),
        ]
        klines = {c: make_stat(5.0) for c in ("600001", "600002", "600003")}
        stock_boards = {c: BOARD_NAME for c in ("600001", "600002", "600003")}
        picks, _ = run(rows, klines, stock_boards=stock_boards)
        self.assertEqual([p["code"] for p in picks], ["600002", "600001", "600003"])


class UniverseAmountTests(unittest.TestCase):
    def test_empty_funnel_contains_week_keys(self):
        funnel = ws._empty_funnel()
        for key in ("week_band", "week_board", "week_price", "week_amount"):
            self.assertIn(key, funnel)

    def test_empty_groups_contains_picks_week(self):
        groups = ws._empty_groups()
        self.assertIn("picks_week", groups)
        self.assertEqual(groups["picks_week"]["items"], [])
        self.assertEqual(groups["picks_week"]["count"], 0)


if __name__ == "__main__":
    unittest.main()
