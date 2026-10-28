import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services import market_service  # noqa: E402


class MarketContractTests(unittest.TestCase):
    def test_opt_float_keeps_missing_as_none_and_zero_as_zero(self):
        self.assertIsNone(market_service._opt_float("-"))
        self.assertIsNone(market_service._opt_float(""))
        self.assertIsNone(market_service._opt_float(None))
        self.assertIsNone(market_service._opt_float("not-a-number"))
        self.assertEqual(market_service._opt_float(0), 0.0)
        self.assertEqual(market_service._opt_float("0"), 0.0)

    def test_opt_int_keeps_missing_as_none(self):
        self.assertIsNone(market_service._opt_int("-"))
        self.assertIsNone(market_service._opt_int(None))
        self.assertEqual(market_service._opt_int(0), 0)
        self.assertEqual(market_service._opt_int("12"), 12)

    def test_stock_parser_does_not_turn_missing_price_into_zero(self):
        stock = market_service._normalize_stock(
            {"f12": "600000", "f14": "浦发银行", "f2": "-", "f3": "-", "f8": "-", "f20": "-", "f62": "-"}
        )
        self.assertIsNone(stock["price"])
        self.assertIsNone(stock["change_pct"])
        self.assertIsNone(stock["turnover_rate"])
        self.assertEqual(stock["source"], "eastmoney")

    def test_stock_parser_preserves_real_zero(self):
        stock = market_service._normalize_stock(
            {"f12": "600000", "f14": "浦发银行", "f2": "0", "f3": "0", "f8": "0"}
        )
        self.assertEqual(stock["price"], 0.0)
        self.assertEqual(stock["change_pct"], 0.0)

    def test_board_parser_keeps_missing_counts_null(self):
        board = market_service._normalize_board(
            {"f12": "BK0001", "f14": "测试板块", "f3": "-", "f104": "-", "f105": None},
            "industry",
        )
        self.assertIsNone(board["change_pct"])
        self.assertIsNone(board["up_count"])
        self.assertIsNone(board["down_count"])

    def test_snapshot_consistency_reports_missing_and_degraded(self):
        degraded, missing = market_service._snapshot_consistency(
            [{"name": "上证指数", "price": None, "change_pct": 0.0}],
            [{"name": "测试板块", "change_pct": None, "source": "sina"}],
        )
        self.assertTrue(degraded)
        self.assertIn("上证指数.price", missing)
        self.assertIn("测试板块.change_pct", missing)

    def test_snapshot_consistency_healthy_snapshot(self):
        degraded, missing = market_service._snapshot_consistency(
            [{"name": "上证指数", "price": 3300.0, "change_pct": 0.0}],
            [],
        )
        self.assertFalse(degraded)
        self.assertEqual(missing, [])

    def test_sort_boards_keeps_missing_values_last(self):
        boards = [
            {"code": "A", "change_pct": None},
            {"code": "B", "change_pct": -1.2},
            {"code": "C", "change_pct": 2.3},
        ]
        ordered = market_service.sort_boards(boards, "change", dedupe=False)
        self.assertEqual([b["code"] for b in ordered], ["C", "B", "A"])


if __name__ == "__main__":
    unittest.main()
