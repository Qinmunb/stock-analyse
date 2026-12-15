"""AI 精选（条件池 → 选 5 → 次日验证）的纯逻辑测试。

不触网：run_selection 只测「池子不足 5 只直接拒选」这条不调用模型的路径；
auto_validate / get_payload 用手工 universe 与临时缓存文件验证口径：
正确 = 次日收盘上涨（>0），停牌缺失不计入分母。
"""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services import ai_pick_service as aps  # noqa: E402


def pick_row(code: str, **over) -> dict:
    row = {
        "code": code,
        "name": f"股{code}",
        "price": 10.0,
        "change_pct": 5.0,
        "days_since_limit_up": 1,
        "streak": 1,
        "change_3d": -2.0,
        "change_5d": 3.0,
        "amount": 6e8,
        "turnover_rate": 5.0,
        "market_cap": 8e9,
        "board_name": "测试板块",
        "board_gap_pct": 2.0,
        "board_hold_days": 3,
    }
    row.update(over)
    return row


def scan_with(pool_codes: list[str]) -> dict:
    """七套口径各放同一批代码，验证并集去重与 passed_sets 记录。"""
    items = [pick_row(c) for c in pool_codes]
    group = {"label": "x", "hint": "", "count": len(items), "items": items}
    return {
        "trade_date": "2026-10-30",
        "picks": group,
        "picks_week": group,
        "picks_dual": group,
        "picks_triple": group,
        "picks_combo": group,
        "picks_stable_a": group,
        "picks_stable_b": group,
    }


class PoolTests(unittest.TestCase):
    def test_pool_unions_and_dedupes(self):
        pool = aps.build_pool(scan_with(["600001", "600002"]))
        self.assertEqual(len(pool), 2)
        self.assertEqual(
            pool[0]["passed_sets"],
            ["三条件", "强势加速", "二条件", "三条件·封板", "四条件·加速封板", "稳定A", "稳定B"],
        )

    def test_selection_refuses_small_pool_without_calling_model(self):
        with tempfile.TemporaryDirectory() as tmp:
            aps.AI_PICKS_CACHE = Path(tmp) / "ai.json"
            result = aps.run_selection(scan_with(["600001", "600002"]))
            self.assertFalse(result["ok"])
            self.assertIn("不足", result["error"])
            self.assertFalse((Path(tmp) / "ai.json").exists())


class LocalSelectTests(unittest.TestCase):
    """降级选择器：模型不可用时按透明规则评分，仍只从池子里选。"""

    def pool(self) -> list[dict]:
        good = {
            "board_gap_pct": 2.0,
            "board_hold_days": 3,
            "streak": 2,
            "change_pct": 4.0,
            "change_3d": -3.0,
            "amount": 1.2e9,
            "market_cap": 9e9,
        }
        codes = [f"6000{i:02d}" for i in range(1, 8)]
        pool = [pick_row(c, **good) for c in codes]
        # 一只明显该被回避的票：高位板 + 缩量 + 微盘 + 板块过热
        pool.append(
            pick_row(
                "600999",
                streak=6,
                amount=1.2e8,
                market_cap=2e9,
                board_gap_pct=12.0,
                change_pct=10.0,
                change_3d=8.0,
            )
        )
        return pool

    def test_picks_five_from_pool_and_avoids_bad_candidate(self):
        picks = aps._local_select(self.pool())
        self.assertEqual(len(picks), 5)
        codes = {p["code"] for p in picks}
        self.assertTrue(codes <= {f"6000{i:02d}" for i in range(1, 8)})
        self.assertNotIn("600999", codes)
        for p in picks:
            self.assertTrue(p["reason"])
            self.assertTrue(1 <= p["confidence"] <= 5)

    def test_run_selection_falls_back_when_model_fails(self):
        import sys
        import types

        with tempfile.TemporaryDirectory() as tmp:
            aps.AI_PICKS_CACHE = Path(tmp) / "ai.json"
            old_mod = sys.modules.get("doubao_analyzer")
            old_chat, old_conf, old_provider = (
                aps.llm_client.chat,
                aps.llm_client.is_configured,
                aps.llm_client.provider_name,
            )
            fake = types.ModuleType("doubao_analyzer")

            def boom(_prompt, **_kw):
                raise RuntimeError("403 Forbidden")

            fake._extract_json = lambda _t: {}
            sys.modules["doubao_analyzer"] = fake
            # 选股现在统一走 llm_client（供应商由配置决定），因此在这里注入失败
            aps.llm_client.chat = boom
            aps.llm_client.is_configured = lambda: True
            aps.llm_client.provider_name = lambda: "test-provider"
            try:
                result = aps.run_selection(scan_with([f"6000{i:02d}" for i in range(1, 8)]))
            finally:
                (
                    aps.llm_client.chat,
                    aps.llm_client.is_configured,
                    aps.llm_client.provider_name,
                ) = (old_chat, old_conf, old_provider)
                if old_mod is None:
                    sys.modules.pop("doubao_analyzer", None)
                else:
                    sys.modules["doubao_analyzer"] = old_mod
            self.assertTrue(result["ok"])
            self.assertEqual(result["batch"]["provider"], "local-rule")
            self.assertIn("403", result["batch"]["provider_error"])
            self.assertEqual(len(result["batch"]["picks"]), 5)
            # 批次已落盘，重跑同一天会覆盖而不是追加
            self.assertEqual(len(aps._load()["batches"]), 1)


class ValidateTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        aps.AI_PICKS_CACHE = Path(self._tmp.name) / "ai.json"
        aps._save(
            {
                # 真实写入顺序是「按时间追加」，get_payload 反序后最新在前
                "batches": [
                    {
                        "trade_date": "2026-10-29",
                        "generated_at": "x",
                        "provider": "test",
                        "pool_size": 5,
                        "picks": [{"code": "600009", "name": "旧"}],
                        # 下一交易日对不上今天的扫描：保持待验证，不拿隔日数据冒充
                        "next_trade_date": "2026-10-30",
                        "validation": None,
                    },
                    {
                        "trade_date": "2026-10-30",
                        "generated_at": "x",
                        "provider": "test",
                        "pool_size": 5,
                        "picks": [
                            {"code": "600001", "name": "甲"},
                            {"code": "600002", "name": "乙"},
                            {"code": "600003", "name": "丙"},
                        ],
                        "next_trade_date": "2026-10-31",
                        "validation": None,
                    },
                ]
            }
        )

    def tearDown(self):
        self._tmp.cleanup()

    def test_validate_uses_next_day_quotes_and_skips_missing(self):
        universe = {
            "600001": {"change_pct": 1.5},   # 涨 → 对
            "600002": {"change_pct": -0.8},  # 跌 → 错
            "600003": {"change_pct": None},  # 停牌 → 不计入分母
        }
        self.assertEqual(aps.auto_validate("2026-10-31", universe), 1)
        payload = aps.get_payload()
        batch = payload["batches"][0]
        self.assertEqual(batch["trade_date"], "2026-10-30")
        self.assertEqual(batch["validation"]["evaluated"], 2)
        self.assertEqual(batch["validation"]["correct"], 1)
        self.assertEqual(batch["validation"]["accuracy"], 50.0)
        # 旧批次没被顺手验证
        self.assertIsNone(payload["batches"][1]["validation"])

    def test_summary_accumulates(self):
        universe = {"600001": {"change_pct": 2.0}, "600002": {"change_pct": 3.0}, "600003": {"change_pct": 0.5}}
        aps.auto_validate("2026-10-31", universe)
        summary = aps.get_payload()["summary"]
        self.assertEqual(summary["picks_evaluated"], 3)
        self.assertEqual(summary["picks_correct"], 3)
        self.assertEqual(summary["accuracy"], 100.0)

    def test_zero_change_counts_as_wrong(self):
        universe = {"600001": {"change_pct": 0.0}, "600002": {"change_pct": 0.1}, "600003": {"change_pct": -1.0}}
        aps.auto_validate("2026-10-31", universe)
        validation = aps.get_payload()["batches"][0]["validation"]
        self.assertEqual(validation["correct"], 1)


if __name__ == "__main__":
    unittest.main()
