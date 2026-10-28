# -*- coding: utf-8 -*-
"""新闻快照指纹：不依赖 FastAPI，便于单测与复用。"""

from __future__ import annotations

import hashlib
import json
from typing import Any

NEWS_SOURCE_KEYS = (
    "flash_news",
    "economic_calendar",
    "cls_telegraph",
    "main_news",
    "cctv_news",
)


def news_fingerprint(raw_news: dict[str, Any]) -> str:
    """对真正参与研判的新闻内容做稳定指纹。

    只保留影响模型结论的字段，去掉 fetch_time / sources_succeeded 这类
    每次抓取都会变、但不改变研判依据的元数据。条目先排序再序列化，
    避免数据源返回顺序波动造成同样的新闻被误判为新快照。
    """
    canonical: dict[str, list[dict[str, str]]] = {}
    for key in NEWS_SOURCE_KEYS:
        items = raw_news.get(key) or []
        if not isinstance(items, list):
            items = []
        rows = []
        for item in items:
            if not isinstance(item, dict):
                continue
            rows.append(
                {
                    "title": str(item.get("title") or ""),
                    "content": str(item.get("content") or ""),
                    "time": str(item.get("time") or ""),
                    "source": str(item.get("source") or ""),
                }
            )
        canonical[key] = sorted(
            rows,
            key=lambda row: (
                row["title"],
                row["content"],
                row["time"],
                row["source"],
            ),
        )
    blob = json.dumps(
        canonical, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def snapshot_key(raw_news: Any) -> str | None:
    """交易日 + 内容指纹。缺少 fetch_time 时返回 None（不缓存）。"""
    if not isinstance(raw_news, dict):
        return None
    stamp = str(raw_news.get("fetch_time") or "").strip()
    if not stamp:
        return None
    day = stamp.split(" ")[0] if " " in stamp else stamp[:10]
    return f"{day}|{news_fingerprint(raw_news)}"
