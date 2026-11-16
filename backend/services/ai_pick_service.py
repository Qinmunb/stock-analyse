# -*- coding: utf-8 -*-
"""
AI 精选：从盘后条件池里挑 5 只「次日买入」候选，并在次日扫描时验证正确率。

链路：
  1. 条件池 = 盘后扫描三套口径（三条件 / 四条件 / 六条件）入选个股的并集。
     池子本身已经过硬条件（涨停 / 回调 / 均线 / 板块站位 / 价格 / 成交额），
     AI 只在这几十只里做「风险收益比」排序，不做全市场海选。
  2. 选股优先指名豆包（doubao_analyzer.call_doubao_api），要求只输出 JSON、
     只能选池内代码；解析后逐只校验，池外代码一律丢弃。
     模型不可用（没配 Key / 403 / 超时 / 返回无法解析）时降级到本地规则评分
     （provider=local-rule），评分项全部来自扫描里的真实字段并在界面公开；
     只有条件池不足 5 只时才彻底不选 —— 宁缺毋滥，不拿空池硬凑。
  3. 验证：批次记录 next_trade_date；当该交易日的扫描跑起来时，用当日全市场
     快照的 change_pct（= 相对选股日收盘的次日涨跌）逐只判定：
     正确 = 次日收盘上涨（> 0），平盘与下跌都算错。
     只在「恰好下一个交易日」验证；那天没扫描就保持待验证，不拿隔日数据冒充次日。
  4. 全部批次落盘 ~/.stock_ai_picks.json，正确率跨天累计。
"""

import json
import threading
from datetime import date, datetime
from pathlib import Path
from typing import Any

from config import AI_PICKS_CACHE
import llm_client

_LOCK = threading.Lock()
_MAX_BATCHES = 30
_PICK_COUNT = 5

# 条件池 → 提示词里的方案名（键与扫描产物的分组键一致）
_SET_LABEL = {"picks": "三条件", "picks_ma5": "四条件", "picks_week": "六条件"}


# ============================================================
# 落盘
# ============================================================

def _load() -> dict[str, Any]:
    path = Path(AI_PICKS_CACHE)
    if not path.exists():
        return {"batches": []}
    try:
        store = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(store, dict) and isinstance(store.get("batches"), list):
            return store
    except Exception:
        pass
    return {"batches": []}


def _save(store: dict[str, Any]) -> None:
    """落盘批次记录。

    写盘失败不能让整次选股白费：本函数在接口主路径上被调用，一旦抛异常，
    FastAPI 会把它变成 500，用户看到的是「接口报错」，其实模型已经选完、
    结果就在内存里。所以这里只吞掉写盘错误，由调用方照常返回批次。

    同时给一条退路：缓存目录在部署环境里可能不可写（HOME 指向 root 拥有的
    目录），此时退到系统临时目录，保证「能返回结果」优先于「能持久化」。
    """
    import tempfile

    path = Path(AI_PICKS_CACHE)
    payload = json.dumps(store, ensure_ascii=False, indent=2)
    last_err: Exception | None = None

    for target in (path, Path(tempfile.gettempdir()) / path.name):
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_suffix(".tmp")
            tmp.write_text(payload, encoding="utf-8")
            tmp.replace(target)
            return
        except Exception as exc:  # noqa: BLE001 - 落盘失败不影响选股结果
            last_err = exc

    print(f"[ai_pick] 批次落盘失败（已忽略，结果仍返回）: {last_err}")


# ============================================================
# 条件池
# ============================================================

def build_pool(scan: dict[str, Any]) -> list[dict[str, Any]]:
    """三套口径入选个股的并集，按代码去重，记录每只通过了哪几套。"""
    pool: dict[str, dict[str, Any]] = {}
    for key, label in _SET_LABEL.items():
        items = (scan.get(key) or {}).get("items") or []
        for row in items:
            code = str(row.get("code") or "").strip()
            if not code:
                continue
            item = pool.setdefault(
                code,
                {
                    "code": code,
                    "name": row.get("name") or code,
                    "price": row.get("price"),
                    "change_pct": row.get("change_pct"),
                    "days_since_limit_up": row.get("days_since_limit_up"),
                    "streak": row.get("streak") or 0,
                    "change_3d": row.get("change_3d"),
                    "change_5d": row.get("change_5d"),
                    "amount": row.get("amount"),
                    "turnover_rate": row.get("turnover_rate"),
                    "market_cap": row.get("market_cap"),
                    "board_name": row.get("board_name") or "",
                    "board_gap_pct": row.get("board_gap_pct"),
                    "board_hold_days": row.get("board_hold_days") or 0,
                    "passed_sets": [],
                },
            )
            item["passed_sets"].append(label)
    return list(pool.values())


def _yi(yuan: Any) -> str:
    try:
        return f"{float(yuan) / 1e8:.1f}"
    except (TypeError, ValueError):
        return "-"


def _pct(value: Any) -> str:
    return "-" if value is None else f"{float(value):+.2f}%"


def _build_prompt(pool: list[dict[str, Any]], trade_date: str) -> str:
    lines = []
    for it in pool:
        lines.append(
            " | ".join(
                [
                    it["code"],
                    it["name"],
                    f"现价{it['price'] if it['price'] is not None else '-'}",
                    f"当日{_pct(it['change_pct'])}",
                    f"距涨停{it['days_since_limit_up']}日",
                    f"{it['streak']}连板",
                    f"3日{_pct(it['change_3d'])}",
                    f"5日{_pct(it['change_5d'])}",
                    f"成交额{_yi(it['amount'])}亿",
                    f"换手{it['turnover_rate'] if it['turnover_rate'] is not None else '-'}%",
                    f"市值{_yi(it['market_cap'])}亿",
                    f"板块{it['board_name'] or '-'}",
                    f"板块离10日线{it['board_gap_pct'] if it['board_gap_pct'] is not None else '-'}%",
                    f"板块连涨{it['board_hold_days']}日",
                    f"通过{'/'.join(it['passed_sets'])}",
                ]
            )
        )
    return (
        f"你是 A 股短线交易的买入候选筛选器。今天是交易日 {trade_date} 盘后。\n"
        "下面每行是一只会同时满足多套硬条件的个股（代码|名称|现价|当日涨跌|距上次涨停|连板|"
        "3日涨跌|5日涨跌|成交额|换手|市值|所属板块|板块离10日线|板块连涨|通过的方案）：\n"
        + "\n".join(lines)
        + f"\n\n任务：从中选出恰好 {_PICK_COUNT} 只「次日买入风险收益比最佳」的标的。\n"
        "偏好：板块强但未过热（离 10 日线 0~6%）、连板高度适中（1~3 板优于高位板）、"
        "当日涨幅未涨停（次日买得到）、成交额大于 3 亿、3 日有过回调。\n"
        "回避：连板 4 板以上的追高票、板块离 10 日线超过 8% 的票、市值小于 30 亿且成交额小于 5 亿的票。\n"
        "只输出一个 JSON 对象，不要任何解释文字：\n"
        '{"picks":[{"code":"6位代码","reason":"不超过40字的买入理由","confidence":1到5的整数}]}'
        f"\n约束：code 必须出自上面的候选，重复与池外代码会被丢弃；不足 {_PICK_COUNT} 只就少给。"
    )


# ============================================================
# 降级选择器：模型不可用时的透明规则评分
# ============================================================

def _score(it: dict[str, Any]) -> tuple[float, list[str]]:
    """返回 (分数, 加分理由)。每一项都来自扫描的真实字段，界面上逐条公开。"""
    score = 0.0
    reasons: list[str] = []

    gap = it.get("board_gap_pct")
    hold = it.get("board_hold_days") or 0
    if gap is not None and 0 <= gap <= 6:
        score += 2
        reasons.append(f"板块离10日线{gap:.1f}%未过热")
    elif gap is not None and gap > 8:
        score -= 3

    streak = it.get("streak") or 0
    if 1 <= streak <= 3:
        score += 2
        reasons.append(f"{streak}连板高度适中")
    elif streak >= 4:
        score -= 3

    chg = it.get("change_pct")
    if chg is not None and chg >= 9.8:
        score -= 3  # 当日已涨停，次日只能追高
    elif chg is not None and 3 <= chg <= 7:
        score += 1

    c3 = it.get("change_3d")
    if c3 is not None and -10 <= c3 <= 0:
        score += 2
        reasons.append(f"3日回调{c3:.1f}%充分")
    elif c3 is not None and c3 > 5:
        score -= 1

    amount = it.get("amount") or 0
    if amount >= 1e9:
        score += 3
        reasons.append(f"成交额{amount / 1e8:.0f}亿流动性好")
    elif amount >= 5e8:
        score += 2
        reasons.append(f"成交额{amount / 1e8:.1f}亿")
    elif amount < 3e8:
        score -= 3

    cap = it.get("market_cap") or 0
    if cap >= 3e9:
        score += 1
    else:
        score -= 2

    score += len(it.get("passed_sets") or [])
    if len(it.get("passed_sets") or []) >= 2:
        reasons.append("多口径共振")

    ds = it.get("days_since_limit_up")
    if ds is not None and 1 <= ds <= 3:
        score += 1

    return score, reasons[:3]


def _local_select(pool: list[dict[str, Any]]) -> list[dict[str, Any]]:
    scored = []
    for it in pool:
        score, reasons = _score(it)
        scored.append((score, it, reasons))
    scored.sort(key=lambda t: (t[0], t[1].get("amount") or 0), reverse=True)
    picks = []
    for score, it, reasons in scored[:_PICK_COUNT]:
        # 信心 1~5：把分数线性映射到区间，全池最高分记 5
        top = scored[0][0] if scored else 0
        confidence = 3 if top <= 0 else max(1, min(5, round(1 + 4 * (score / top))))
        picks.append({**it, "reason": " · ".join(reasons) or "综合评分靠前", "confidence": confidence})
    return picks


# ============================================================
# 选股
# ============================================================

def run_selection(scan: dict[str, Any]) -> dict[str, Any]:
    """从扫描产物的条件池里选 5 只。失败一律 ok=False，不兜底不硬凑。"""
    trade_date = str(scan.get("trade_date") or "")
    pool = build_pool(scan)
    if len(pool) < _PICK_COUNT:
        return {
            "ok": False,
            "error": f"条件池只有 {len(pool)} 只候选（不足 {_PICK_COUNT} 只），本次不选",
            "pool_size": len(pool),
        }
    if not llm_client.is_configured():
        return {
            "ok": False,
            "error": f"LLM_API_KEY 未配置（供应商 {llm_client.provider_name()}），AI 精选不可用",
            "pool_size": len(pool),
        }

    import doubao_analyzer

    # 供应商跟着配置走：豆包 / workbuddy / deepseek 都从这里取，
    # 界面上的「豆包模型选出」标签依赖这个值区分模型与本地规则。
    provider = llm_client.provider_name()
    provider_error = ""
    picks: list[dict[str, Any]] = []
    try:
        # 走统一客户端（能识别 SSE 流式响应），不再直连豆包
        raw = llm_client.chat(_build_prompt(pool, trade_date), max_tokens=4000)
        parsed = doubao_analyzer._extract_json(raw)
        by_code = {it["code"]: it for it in pool}
        seen: set[str] = set()
        for row in (parsed or {}).get("picks") or []:
            if not isinstance(row, dict):
                continue
            code = str(row.get("code") or "").strip()
            base = by_code.get(code)
            if not base or code in seen:
                continue
            seen.add(code)
            try:
                confidence = max(1, min(5, int(row.get("confidence") or 0)))
            except (TypeError, ValueError):
                confidence = 0
            picks.append(
                {
                    **base,
                    "reason": str(row.get("reason") or "").strip()[:60],
                    "confidence": confidence,
                }
            )
            if len(picks) >= _PICK_COUNT:
                break
    except Exception as exc:  # 网络 / 超时 / 403 都走降级
        # doubao_analyzer 已把方舟的 4xx 翻成「原因 + 该去哪儿处理」，
        # 这里直接用它给的文案，不再包一层英文堆栈。
        provider_error = str(exc).strip()[:300] or exc.__class__.__name__

    if not picks:
        # 模型不可用或没给有效代码：降级到透明规则评分，并在批次里留下原因
        provider = "local-rule"
        if provider_error:
            provider_error = f"模型不可用（{provider_error}），已降级为本地规则评分"
        picks = _local_select(pool)
    if not picks:
        return {"ok": False, "error": "没有可用的选择结果", "pool_size": len(pool)}

    batch = {
        "trade_date": trade_date,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "provider": provider,
        "provider_error": provider_error,
        "pool_size": len(pool),
        "picks": picks,
        "next_trade_date": _next_trade_date(trade_date),
        "validation": None,
    }
    with _LOCK:
        store = _load()
        store["batches"] = [b for b in store["batches"] if b.get("trade_date") != trade_date]
        store["batches"].append(batch)
        store["batches"] = store["batches"][-_MAX_BATCHES:]
        _save(store)
    return {"ok": True, "batch": batch}


def _next_trade_date(trade_date: str) -> str | None:
    try:
        import trading_calendar
        from datetime import timedelta

        day = date.fromisoformat(trade_date)
        # next_trading_day 是「含当天」语义，这里要严格的下一个交易日
        return trading_calendar.next_trading_day(day + timedelta(days=1)).isoformat()
    except Exception:
        return None


# ============================================================
# 次日验证
# ============================================================

def auto_validate(trade_date: str, universe: dict[str, dict[str, Any]]) -> int:
    """
    扫描钩子：用当日全市场快照验证「选股日 = 上一交易日」的批次。
    universe[code]["change_pct"] 即相对选股日收盘的次日涨跌。
    返回本次验证掉的批次数。
    """
    if not trade_date or not universe:
        return 0
    done = 0
    with _LOCK:
        store = _load()
        for batch in store["batches"]:
            if batch.get("validation") or batch.get("next_trade_date") != trade_date:
                continue
            results = []
            for pick in batch.get("picks") or []:
                quote = universe.get(pick["code"])
                nxt = (quote or {}).get("change_pct")
                if nxt is None:
                    continue  # 停牌 / 快照缺失：不计入分母，不猜
                results.append(
                    {
                        "code": pick["code"],
                        "name": pick.get("name") or pick["code"],
                        "next_change_pct": round(float(nxt), 2),
                        "correct": float(nxt) > 0,
                    }
                )
            if not results:
                continue
            correct = sum(1 for r in results if r["correct"])
            batch["validation"] = {
                "trade_date": trade_date,
                "evaluated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "results": results,
                "correct": correct,
                "evaluated": len(results),
                "accuracy": round(correct / len(results) * 100, 1),
            }
            done += 1
        if done:
            _save(store)
    return done


# ============================================================
# 对外读取
# ============================================================

def get_payload() -> dict[str, Any]:
    with _LOCK:
        store = _load()
    batches = list(reversed(store.get("batches") or []))
    evaluated = [b["validation"] for b in batches if b.get("validation")]
    picks_evaluated = sum(v["evaluated"] for v in evaluated)
    picks_correct = sum(v["correct"] for v in evaluated)
    return {
        "batches": batches,
        "latest": batches[0] if batches else None,
        "pending": [b for b in batches if not b.get("validation")],
        "summary": {
            "batches_evaluated": len(evaluated),
            "picks_evaluated": picks_evaluated,
            "picks_correct": picks_correct,
            "accuracy": round(picks_correct / picks_evaluated * 100, 1) if picks_evaluated else None,
        },
    }
