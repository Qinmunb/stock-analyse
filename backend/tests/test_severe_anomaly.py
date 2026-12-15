import json
import sys
import tempfile
import unittest
from contextlib import ExitStack
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services import severe_anomaly as rules
from services import watchlist_service as service


def series(tail, index_tail=None, code="600001"):
    changes = [0.0] * (60 - len(tail)) + tail
    index_changes = [0.0] * (60 - len(index_tail or [])) + (index_tail or [])
    prices = [10.0]
    bars = [{"day": (date(2026, 1, 1) + timedelta(days=offset)).isoformat()} for offset in range(61)]
    benchmark = {}
    for offset, change in enumerate(changes):
        prices.append(prices[-1] * (1 + change / 100))
        benchmark[bars[offset + 1]["day"]] = index_changes[offset]
    return code, bars, prices, {rules.benchmark_for(code): benchmark}


class SevereForecastTests(unittest.TestCase):
    def test_ordinary_anomaly_does_not_exclude(self):
        result = rules.compute_forecast(*series([7.0] * 3))
        self.assertFalse(result["anomaly_forecast"])
        self.assertFalse(service._is_anomaly_risk(result))

    def test_three_ordinary_events_are_not_inferred_as_severe(self):
        result = rules.compute_forecast(*series([7, 7, 7, -15, 7, 7, 7, -15, 7, 7, 7]))
        self.assertIsNone(result["anomaly_events3"])
        self.assertFalse(result["anomaly_forecast"])

    def test_compounded_returns_and_next_day_threshold(self):
        result = rules.compute_forecast(*series([8.0] * 9))
        self.assertAlmostEqual(result["anomaly_dev10"], (1.08 ** 9 - 1) * 100, places=3)
        self.assertTrue(result["anomaly_forecast"])
        self.assertGreater(result["anomaly_need"], 0)
        self.assertLess(result["anomaly_need"], 1)
        self.assertTrue(service._is_anomaly_risk(result))

    def test_tomorrow_drops_oldest_day(self):
        result = rules.compute_forecast(*series([10] + [6.5] * 9))
        self.assertFalse(result["anomaly_forecast"])
        self.assertGreater(result["anomaly_need"], 10)

    def test_30_day_severe_line_is_included(self):
        result = rules.compute_forecast(*series([3.7] * 29))
        self.assertTrue(result["anomaly_forecast"])
        self.assertEqual(result["anomaly_rule"], "30日内累计偏离+200%")

    def test_today_already_triggered_is_not_tomorrow_new_risk(self):
        result = rules.compute_forecast(*series([10] * 8))
        self.assertTrue(result["anomaly_triggered"])
        self.assertFalse(service._is_anomaly_risk(result))

    def test_previous_severe_event_needs_reset_evidence(self):
        result = rules.compute_forecast(*series([10] * 8 + [-10, -10]))
        self.assertIsNone(result["anomaly_forecast"])
        self.assertIn("重置", result["anomaly_status"])

    def test_benchmark_growth_reduces_deviation(self):
        result = rules.compute_forecast(*series([8] * 9, [8] * 9))
        self.assertEqual(result["anomaly_dev10"], 0)
        self.assertFalse(result["anomaly_forecast"])

    def test_unknown_and_missing_sessions_do_not_remove(self):
        inputs = series([8] * 9)
        inputs[3][rules.benchmark_for(inputs[0])].pop(inputs[1][-3]["day"])
        self.assertIsNone(rules.compute_forecast(*inputs)["anomaly_forecast"])
        self.assertIsNone(rules.compute_forecast(*series([8] * 9, code="920001"))["anomaly_forecast"])

    def test_correct_board_benchmarks(self):
        self.assertEqual(rules.benchmark_for("600001"), "sh000002")
        self.assertEqual(rules.benchmark_for("000001"), "sz399107")
        self.assertEqual(rules.benchmark_for("300001"), "sz399102")
        self.assertEqual(rules.benchmark_for("688001"), "sh000688")

    def test_price_tick_limit_and_st_cap(self):
        result = {"anomaly_trigger_price": 10.50, "anomaly_triggered": False}
        self.assertTrue(rules.apply_limit(result, 10, 5)["anomaly_forecast"])
        self.assertFalse(rules.apply_limit(dict(result, anomaly_trigger_price=10.51), 10, 5)["anomaly_forecast"])

    def test_legacy_flags_do_not_remove(self):
        self.assertFalse(service._is_anomaly_risk({"anomaly_triggered": True}))
        self.assertFalse(service._is_anomaly_risk({"anomaly_forecast": True, "anomaly_need": 2}))

    def test_old_disk_cache_is_invalidated(self):
        with tempfile.TemporaryDirectory() as folder:
            cache = Path(folder) / "cache.json"
            payload = {"trade_date": "2026-11-25", "payload": {"trade_date": "2026-11-25"}}
            cache.write_text(json.dumps(payload), encoding="utf-8")
            with patch.object(service, "WATCHLIST_CACHE", cache):
                self.assertIsNone(service._load_disk_cache("2026-11-25"))
                payload["payload"]["screen_rule_version"] = rules.RULE_VERSION
                cache.write_text(json.dumps(payload), encoding="utf-8")
                self.assertIsNotNone(service._load_disk_cache("2026-11-25"))

    def test_board_only_exclusion_is_in_removed_list_and_counts(self):
        risk = dict(rules.compute_forecast(*series([8] * 9)), code="600001", board_live_above=True)
        with ExitStack() as stack:
            stack.enter_context(patch.object(service, "_build_limit_up_items", return_value=[]))
            stack.enter_context(patch.object(service, "_build_picks", return_value=([risk], {})))
            for name in ("_build_picks_week", "_build_picks_combo", "_build_picks_merged"):
                stack.enter_context(patch.object(service, name, return_value=[]))
            for name in ("_build_picks_sealed", "_build_picks_stable"):
                stack.enter_context(patch.object(service, name, return_value=([], [])))
            result = service._build_result("2026-11-25", "2026-11-25 16:00:00", 0, {}, {}, {}, [], [], 0, {}, {}, 0, [])
        self.assertEqual(result["picks"]["count"], 0)
        self.assertEqual(result["picks_anomaly"]["items"][0]["code"], "600001")
        self.assertEqual(result["funnel"]["anomaly_forecast"], 1)
        self.assertEqual(result["funnel"]["anomaly_excluded"], 1)

    def test_all_pools_share_only_next_day_severe_exclusions(self):
        forecast = dict(rules.compute_forecast(*series([8] * 9)), code="600001")
        current = dict(rules.compute_forecast(*series([10] * 8)), code="600002")
        ordinary = dict(rules.compute_forecast(*series([7] * 3)), code="600003")
        removed = {}
        for unused in range(2):
            kept = service._apply_anomaly_filter([forecast, current, ordinary], removed)
            self.assertEqual([pick["code"] for pick in kept], ["600002", "600003"])
        self.assertEqual(list(removed), ["600001"])


if __name__ == "__main__":
    unittest.main()
