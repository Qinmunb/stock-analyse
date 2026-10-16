# -*- coding: utf-8 -*-
"""
新闻数据采集模块 - 多源拉取 A 股盘前财经新闻
数据源: AkShare (东方财富、财联社、百度财经、央视新闻等)
策略: 5 个源并发拉取，单源失败不影响其他源；每个源最多 NEWS_MAX_RETRIES(2) 次
      重试、单次超时 NEWS_REQUEST_TIMEOUT(25) 秒、退避 NEWS_BASE_BACKOFF^n(1.2^n)。
      这些是新闻专用参数，与全局的 MAX_RETRIES/REQUEST_TIMEOUT 解耦：
      新闻讲究「够快才有用」，单源快速失败远好过拖住整批。
"""

import time
import traceback
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime

from config import (
    MAX_FLASH_NEWS,
    MAX_CLS_NEWS,
    MAX_MAIN_NEWS,
    MAX_CCTV_NEWS,
    NEWS_MAX_RETRIES,
    NEWS_REQUEST_TIMEOUT,
    NEWS_BASE_BACKOFF,
)


def _call_with_timeout(func, timeout: float, args=(), kwargs=None):
    """在线程中调用函数，超时则返回 None"""
    result = [None]
    error = [None]

    def target():
        try:
            result[0] = func(*args, **(kwargs or {}))
        except Exception as e:
            error[0] = e

    t = threading.Thread(target=target, daemon=True)
    t.start()
    t.join(timeout)
    if t.is_alive():
        return None, TimeoutError(f"请求超时 ({timeout}s)")
    return result[0], error[0]


def _retry(func, name: str, **kwargs):
    """
    带重试和退避的通用包装器，含超时控制
    返回 DataFrame 或 None

    使用新闻专用参数（NEWS_*）：单源 25 秒超时、最多 2 次、退避 1.2^n。
    原先复用全局的 60 秒 / 3 次 / 1.5^n，一个死掉的源要耗掉三分钟以上，
    而 5 个源是并发拉取的，整批就被最慢的那个拖住。新闻讲究「够快才有用」，
    单源快速失败、其余源照常返回，远好过让用户盯着骨架屏。
    """
    last_err = None
    for attempt in range(1, NEWS_MAX_RETRIES + 1):
        try:
            result, err = _call_with_timeout(func, NEWS_REQUEST_TIMEOUT, kwargs=kwargs)
            if err is not None:
                last_err = err
                if attempt < NEWS_MAX_RETRIES:
                    wait = NEWS_BASE_BACKOFF ** attempt
                    print(f"  [{name}] 第{attempt}次失败，{wait:.1f}秒后重试: {err}")
                    time.sleep(wait)
                continue
            if result is not None and not (hasattr(result, "empty") and result.empty):
                return result
            if attempt < NEWS_MAX_RETRIES:
                time.sleep(NEWS_BASE_BACKOFF ** attempt)
        except Exception as e:
            last_err = e
            if attempt < NEWS_MAX_RETRIES:
                wait = NEWS_BASE_BACKOFF ** attempt
                print(f"  [{name}] 第{attempt}次失败，{wait:.1f}秒后重试: {e}")
                time.sleep(wait)
    if last_err:
        print(f"  [{name}] 重试{NEWS_MAX_RETRIES}次后仍失败: {last_err}")
    return None


def _normalize_news(
    items, title_col, content_col, time_col, source_name, date_col=None
):
    """
    将 DataFrame 行转换为统一格式的 dict 列表
    [{title, content, time, source}, ...]

    date_col: 当数据源只有「日期」而没有「时间」时使用，格式化为
              YYYY-MM-DD 00:00:00（与其它源 19 字符时间串保持一致）。
    """
    if items is None:
        return []
    result = []
    for _, row in items.iterrows():
        try:
            title = str(row.get(title_col, "")).strip()
            content = str(row.get(content_col, "")).strip()
            if date_col is not None:
                time_str = _date_to_stamp(row.get(date_col))
            else:
                t = row.get(time_col, "")
                time_str = str(t).strip() if t is not None else ""
            if title or content:
                result.append({
                    "title": title[:200],       # 截断过长标题
                    "content": content[:500],   # 截断过长内容
                    "time": time_str[:19],
                    "source": source_name,
                })
        except Exception:
            continue
    return result


def _date_to_stamp(value) -> str:
    """把 20261015 / 2026-10-15 / Timestamp 统一成 YYYY-MM-DD 00:00:00。"""
    if value is None:
        return ""
    s = str(value).strip()
    digits = "".join(ch for ch in s if ch.isdigit())
    if len(digits) >= 8:
        return f"{digits[0:4]}-{digits[4:6]}-{digits[6:8]} 00:00:00"
    return ""


# ============================================================
# 数据源 1: 东方财富 7×24 全球快讯 (P0)
# ============================================================
def fetch_flash_news():
    """东方财富 7x24 全球快讯 — 盘前最新消息"""
    import akshare as ak
    df = _retry(ak.stock_info_global_em, "东财7x24")
    if df is None:
        return []
    # 列: 标题, 摘要, 发布时间
    col_map = {}
    for c in df.columns:
        cl = str(c).lower()
        if "标题" in c or "title" in cl:
            col_map.setdefault("title", c)
        elif "摘要" in c or "内容" in c or "content" in cl or "summary" in cl:
            col_map.setdefault("content", c)
        elif "时间" in c or "time" in cl or "date" in cl:
            col_map.setdefault("time", c)
    title_c = col_map.get("title", df.columns[0])
    content_c = col_map.get("content", df.columns[-1])
    time_c = col_map.get("time", df.columns[-1])
    items = _normalize_news(df.head(MAX_FLASH_NEWS), title_c, content_c, time_c, "东财7x24")
    print(f"  [东财7x24] 获取 {len(items)} 条")
    return items


# ============================================================
# 数据源 2: 百度财经宏观经济日历 (P0)
# ============================================================
def fetch_economic_calendar(today: date):
    """百度财经宏观经济日历 — 当日重要经济事件"""
    import akshare as ak
    df = _retry(ak.news_economic_baidu, "百度经济日历", date=today.isoformat())
    if df is None or df.empty:
        print(f"  [百度经济日历] 今日无数据")
        return []
    items = []
    for _, row in df.iterrows():
        try:
            # 尝试中英文列名
            country = str(row.get("国家", row.get("country", "")))
            event = str(row.get("事件", row.get("event", "")))
            importance = str(row.get("重要性", row.get("importance", "")))
            if event and event != "nan":
                items.append({
                    "title": event[:200],
                    "content": f"{country} | 重要性: {importance}",
                    "time": today.isoformat(),
                    "source": "百度经济日历",
                })
        except Exception:
            continue
    print(f"  [百度经济日历] 获取 {len(items)} 条")
    return items


# ============================================================
# 数据源 3: 财联社电报 (P1)
# ============================================================
def fetch_cls_telegraph():
    """财联社电报 — 全球即时新闻（接口较慢，只尝试1次）"""
    import akshare as ak
    for func_name in ["stock_info_global_cls", "stock_telegraph_cls"]:
        func = getattr(ak, func_name, None)
        if func is not None:
            result, err = _call_with_timeout(func, 15)
            if err is not None:
                print(f"  [财联社] 请求超时，跳过此源")
                return []
            if result is not None and not result.empty:
                df = result
                col_map = {}
                for c in df.columns:
                    cs = str(c)
                    if "标题" in cs or "title" in cs.lower():
                        col_map.setdefault("title", c)
                    elif "内容" in cs or "content" in cs.lower():
                        col_map.setdefault("content", c)
                    elif "时间" in cs or "time" in cs.lower():
                        col_map.setdefault("time", c)
                title_c = col_map.get("title", df.columns[0])
                content_c = col_map.get("content", df.columns[-1])
                time_c = col_map.get("time", df.columns[-1])
                items = _normalize_news(df.head(MAX_CLS_NEWS), title_c, content_c, time_c, "财联社")
                print(f"  [财联社] 获取 {len(items)} 条")
                return items
    print(f"  [财联社] AkShare 无可用接口，跳过")
    return []


# ============================================================
# 数据源 4: A 股主要新闻 (P1)
# ============================================================
def fetch_main_news():
    """A股主要新闻头条"""
    import akshare as ak
    for func_name in ["stock_news_main_cx", "stock_info_a_news_em"]:
        func = getattr(ak, func_name, None)
        if func is not None:
            df = _retry(func, f"A股主要新闻({func_name})")
            if df is not None and not df.empty:
                # stock_news_main_cx 实际列: tag(分类标签), summary(正文), url
                # summary 第一句作为标题，tag 作为分类标注
                items = []
                for _, row in df.head(MAX_MAIN_NEWS).iterrows():
                    try:
                        tag = str(row.get("tag", "")) if "tag" in df.columns else ""
                        summary = str(row.get("summary", ""))
                        # 用 summary 前60字作为标题
                        title = summary[:80].strip()
                        if title:
                            # 附加分类标签
                            full_title = f"[{tag}] {title}" if tag else title
                            items.append({
                                "title": full_title[:200],
                                "content": summary[:500],
                                "time": "",  # stock_news_main_cx 无时间列
                                "source": "A股要闻",
                            })
                    except Exception:
                        continue
                print(f"  [A股要闻] 获取 {len(items)} 条")
                return items
    print(f"  [A股要闻] AkShare 无可用接口，跳过")
    return []


# ============================================================
# 数据源 5: 央视新闻 (P2, 政策角度)
# ============================================================
def fetch_cctv_news(today: date):
    """央视新闻联播摘要 — 政策动态"""
    import akshare as ak
    func = getattr(ak, "news_cctv", None)
    if func is None:
        print(f"  [央视新闻] AkShare 无此接口，跳过")
        return []
    # news_cctv 需要 YYYYMMDD 格式（无横线）
    date_str = today.strftime("%Y%m%d")
    df = _retry(func, "央视新闻", date=date_str)
    if df is None:
        return []
    # news_cctv 实际列只有 ['date', 'title', 'content'] —— 没有 time 列。
    # 旧代码用 col_map.get("time", df.columns[-1]) 兜底，恰好落到 content 上，
    # 于是每张卡片的「时间」位置被塞进正文前 19 个字。这里改成显式取 date 列，
    # 并把它格式化成与其它源一致的 YYYY-MM-DD HH:MM:SS。
    col_map = {}
    for c in df.columns:
        cs = str(c)
        if cs in ("date", "时间") or "时间" in cs or "time" in cs.lower():
            col_map.setdefault("date", c)
        elif "标题" in cs or "title" in cs.lower():
            col_map.setdefault("title", c)
        elif "内容" in cs or "content" in cs.lower():
            col_map.setdefault("content", c)
    title_c = col_map.get("title", df.columns[0])
    content_c = col_map.get("content", df.columns[-1])
    date_c = col_map.get("date")
    items = _normalize_news(
        df.head(MAX_CCTV_NEWS), title_c, content_c, None, "央视新闻", date_col=date_c
    )
    print(f"  [央视新闻] 获取 {len(items)} 条")
    return items


# ============================================================
# 统一切换: 拉取所有源
# ============================================================
def fetch_all_news(today: date = None) -> dict:
    """
    拉取所有新闻源，返回统一结构
    返回:
    {
        "flash_news": [{title, content, time, source}, ...],
        "economic_calendar": [...],
        "cls_telegraph": [...],
        "main_news": [...],
        "cctv_news": [...],
        "fetch_time": "2026-06-17 08:45:32",
        "sources_attempted": 5,
        "sources_succeeded": 3,
        "total_items": 150,
    }
    """
    if today is None:
        today = date.today()

    print("\n" + "=" * 60)
    print("  开始拉取新闻数据...")
    print("=" * 60)

    # 各源彼此独立，使用有限线程并行拉取，单源失败不会阻塞其他源。
    fetchers = {
        "flash_news": (fetch_flash_news, {}),
        "economic_calendar": (fetch_economic_calendar, {"today": today}),
        "cls_telegraph": (fetch_cls_telegraph, {}),
        "main_news": (fetch_main_news, {}),
        "cctv_news": (fetch_cctv_news, {"today": today}),
    }
    results = {key: [] for key in fetchers}
    with ThreadPoolExecutor(max_workers=len(fetchers), thread_name_prefix="news") as pool:
        futures = {
            pool.submit(func, **kwargs): key
            for key, (func, kwargs) in fetchers.items()
        }
        for future in as_completed(futures):
            key = futures[future]
            try:
                results[key] = future.result() or []
            except Exception as exc:
                print(f"  [{key}] 未处理异常，跳过此源: {exc}")

    # 统计
    source_names = ["flash_news", "economic_calendar", "cls_telegraph", "main_news", "cctv_news"]
    succeeded = sum(1 for k in source_names if len(results.get(k, [])) > 0)
    total_items = sum(len(results.get(k, [])) for k in source_names)

    results["fetch_time"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    results["sources_attempted"] = 5
    results["sources_succeeded"] = succeeded
    results["total_items"] = total_items

    print("-" * 60)
    print(f"  拉取完成: {succeeded}/5 源成功, 共 {total_items} 条新闻")
    print("=" * 60 + "\n")
    return results


if __name__ == "__main__":
    # 单独测试
    result = fetch_all_news()
    for key, items in result.items():
        if isinstance(items, list):
            print(f"\n--- {key}: {len(items)} 条 ---")
            for item in items[:3]:
                print(f"  [{item['source']}] {item['title'][:60]}")
