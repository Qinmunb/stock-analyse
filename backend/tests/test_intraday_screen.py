import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services import intraday_screen as live
from services import watchlist_service as service


def quote(price=16, high=16):
    return {"symbol": "sz000001", "code": "000001", "name": "测试股", "price": price, "previous": 15,
            "open": 15.6, "high": high, "low": 15.5, "change_pct": (price / 15 - 1) * 100, "quote_time": "20261127100000"}


class IntradayTests(unittest.TestCase):
    def setUp(self):
        self.old_live = dict(service._LIVE_CACHE)
        self.old_closed = dict(service._MEM_CACHE)
        service._LIVE_CACHE.update(payload=None, at=0)

    def tearDown(self):
        service._LIVE_CACHE.clear()
        service._LIVE_CACHE.update(self.old_live)
        service._MEM_CACHE.clear()
        service._MEM_CACHE.update(self.old_closed)

    def test_mode_uses_beijing_time_and_trading_calendar(self):
        self.assertEqual(live.screen_mode(now=datetime(2026, 11, 27, 2, tzinfo=timezone.utc), trading_day=True), "intraday")
        self.assertEqual(live.screen_mode(now=datetime(2026, 11, 27, 9, tzinfo=live.CHINA), trading_day=True), "close")
        self.assertEqual(live.screen_mode(now=datetime(2026, 11, 27, 15, 30, tzinfo=live.CHINA), trading_day=True), "close")
        self.assertEqual(live.screen_mode(now=datetime(2026, 11, 28, 10, tzinfo=live.CHINA), trading_day=False), "close")
        self.assertEqual(live.screen_mode("close", now=datetime(2026, 11, 27, 10, tzinfo=live.CHINA), trading_day=True), "close")
        with self.assertRaises(ValueError):
            live.screen_mode("intraday", now=datetime(2026, 11, 28, 10, tzinfo=live.CHINA), trading_day=False)

    def test_source_timestamp_staleness_and_breaks(self):
        now = datetime(2026, 11, 27, 10, tzinfo=live.CHINA)
        self.assertTrue(live.quote_fresh("20261127095900", now))
        self.assertFalse(live.quote_fresh("20261126150000", now))
        self.assertFalse(live.quote_fresh("20261127095000", now))
        self.assertTrue(live.quote_fresh("20261127113000", now.replace(hour=12)))
        self.assertTrue(live.quote_fresh("20261127150000", now.replace(hour=15, minute=20)))
        self.assertFalse(live.quote_fresh("20261127113000", now.replace(hour=13, minute=10)))

    def test_current_bar_replaces_today_and_checks_previous_session(self):
        history = [{"day": "2026-11-26", "close": 15}, {"day": "2026-11-27", "close": 100}]
        rows = live.current_bar(history, quote(), "2026-11-27", "2026-11-26")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[-1]["close"], 16)
        self.assertEqual(history[-1]["close"], 100)
        self.assertEqual(live.current_bar(history, quote(), "2026-11-27", "2026-11-25"), [])
        self.assertEqual(live.current_bar(history, dict(quote(), previous=18), "2026-11-27", "2026-11-26"), [])

    def test_high_of_day_does_not_mean_sealed_limit(self):
        self.assertFalse(live.at_limit(quote()))
        self.assertTrue(live.at_limit(quote(16.5, 16.5)))
        self.assertFalse(live.at_limit(quote(16.4, 16.5)))
        self.assertTrue(live.at_limit(dict(quote(15.75, 15.75), name="ST测试")))

    def test_today_pool_removes_opened_limits_and_adds_new_limit_stocks(self):
        pools = {"2026-11-26": [{"code": "000001"}], "2026-11-27": [{"code": "000002", "name": "炸板", "streak": 2}]}
        quotes = {"000001": quote(16.5, 16.5), "000002": dict(quote(), code="000002")}
        rows = live.today_pool(quotes, pools, ["2026-11-26", "2026-11-27"])
        self.assertEqual([row["code"] for row in rows], ["000001"])
        self.assertEqual(rows[0]["streak"], 2)

    def test_stats_recompute_with_current_price_instead_of_yesterdays_close(self):
        bars = [{"day": "2026-11-" + str(21 + offset), "close": value, "high": value, "open": value} for offset, value in enumerate([10, 11, 12, 13, 14, 15])]
        response = Mock()
        response.json.return_value = bars + [{"day": "2026-11-27", "close": 99}]
        with patch.object(service.requests, "get", return_value=response):
            result = service._fetch_kline_stats("sz000001", {}, {"sz000001": quote()}, "2026-11-27", "2026-11-26")
        self.assertEqual(result["close"], 16)
        self.assertAlmostEqual(result["change_5d"], round((16 / 11 - 1) * 100, 2))
        self.assertAlmostEqual(result["ma5_gap"], round((16 / 14 - 1) * 100, 2))
        self.assertFalse(result["sealed"])

    def test_live_cache_is_separate_and_force_really_rescans(self):
        closed = {"trade_date": "2026-11-26", "picks": {"count": 99}}
        service._MEM_CACHE["payload"] = closed
        payload = {"trade_date": "2026-11-27", "screen_mode": "intraday"}
        with patch.object(live, "screen_mode", return_value="intraday"), patch.object(live, "now_china", return_value=datetime(2026, 11, 27, 10, tzinfo=live.CHINA)), patch.object(service, "_scan", return_value=payload) as scan, patch.object(service, "_save_disk_cache") as disk:
            service.build_watchlist(mode="auto")
            service.build_watchlist(mode="auto")
            self.assertEqual(scan.call_count, 1)
            service.build_watchlist(force=True, mode="auto")
            self.assertEqual(scan.call_count, 2)
            self.assertIs(service._MEM_CACHE["payload"], closed)
            disk.assert_not_called()

    def test_live_scan_does_not_validate_ai_or_use_stale_quotes(self):
        response = {"trade_date": "2026-11-27", "error": ""}
        q = quote(16.5, 16.5)
        with patch.object(service, "_latest_trade_date", return_value="2026-11-26"), patch.object(service, "_recent_trade_dates", return_value=["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]), patch.object(live, "now_china", return_value=datetime(2026, 11, 27, 10, tzinfo=live.CHINA)), patch.object(service, "_fetch_universe", return_value={"000001": q}), patch.object(service, "_fetch_limit_up_pools", return_value={}), patch.object(live, "fetch_quotes", return_value={"sz000001": q}), patch.object(service, "_fetch_index_changes", return_value={}), patch.object(service, "_fetch_klines", return_value={"000001": {"close": 16.5}}), patch.object(service, "_fetch_streak_boards", return_value={"boards": [], "all": [], "index": {}, "ok": True}), patch.object(service, "_fetch_board_names", return_value=[]), patch.object(service, "_build_result", return_value=response), patch("services.ai_pick_service.auto_validate") as validate:
            result = service._scan(intraday=True)
            self.assertEqual(result["screen_mode"], "intraday")
            self.assertTrue(result["provisional"])
            self.assertEqual(result["quote_time_start"], "20261127100000")
            validate.assert_not_called()
            with patch.object(live, "fetch_quotes", return_value={}):
                with self.assertRaisesRegex(RuntimeError, "覆盖不足"):
                    service._scan(intraday=True)


if __name__ == "__main__":
    unittest.main()
