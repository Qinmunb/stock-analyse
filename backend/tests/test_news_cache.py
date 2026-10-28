import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services.news_identity import news_fingerprint, snapshot_key  # noqa: E402


def make_news():
    return {
        "flash_news": [
            {
                "title": "央行公开市场操作",
                "content": "开展 5000 亿元逆回购",
                "time": "2026-10-28 08:30:00",
                "source": "财联社",
            }
        ],
        "economic_calendar": [],
        "cls_telegraph": [],
        "main_news": [],
        "cctv_news": [],
        "fetch_time": "2026-10-28 08:45:00",
        "sources_attempted": 5,
        "sources_succeeded": 1,
        "total_items": 1,
    }


class NewsCacheTests(unittest.TestCase):
    def test_ignores_fetch_time_and_success_count(self):
        first = make_news()
        second = copy.deepcopy(first)
        second["fetch_time"] = "2026-10-28 08:50:00"
        second["sources_succeeded"] = 2
        self.assertEqual(snapshot_key(first), snapshot_key(second))

    def test_content_change_with_same_count_invalidates_cache(self):
        first = make_news()
        second = copy.deepcopy(first)
        second["flash_news"][0]["content"] = "开展 3000 亿元逆回购"
        self.assertEqual(second["total_items"], first["total_items"])
        self.assertNotEqual(snapshot_key(first), snapshot_key(second))

    def test_ignores_item_order(self):
        first = make_news()
        first["main_news"] = [
            {"title": "A", "content": "a", "time": "t", "source": "s"},
            {"title": "B", "content": "b", "time": "t", "source": "s"},
        ]
        second = copy.deepcopy(first)
        second["main_news"].reverse()
        self.assertEqual(snapshot_key(first), snapshot_key(second))

    def test_rejects_missing_fetch_time(self):
        payload = make_news()
        payload["fetch_time"] = ""
        self.assertIsNone(snapshot_key(payload))

    def test_tolerates_malformed_items(self):
        for bad_item in (None, 1, "not-a-dict", []):
            with self.subTest(bad_item=bad_item):
                payload = make_news()
                payload["flash_news"] = [bad_item]
                key = snapshot_key(payload)
                self.assertIsNotNone(key)
                self.assertEqual(len(key.split("|")[-1]), 16)

    def test_fingerprint_length_is_stable(self):
        self.assertEqual(len(news_fingerprint(make_news())), 16)


if __name__ == "__main__":
    unittest.main()
