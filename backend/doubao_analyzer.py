# -*- coding: utf-8 -*-
"""
豆包 AI 综合分析模块

在原「新闻归纳」的基础上，把**实时市场数据**（指数行情、市场宽度、
板块排行、主力资金流向、涨停/跌停情绪、涨跌榜）与新闻一起送进模型，
并要求模型做「新闻 ↔ 市场表现」的交叉验证，输出一份更全面、可追溯的
盘前/盘中综合研判。

三层能力：
  1. `analyze_news`            豆包综合分析（主路径）
  2. `_local_analysis`         无 API 时的本地证据分析（同时使用新闻与市场数据）
  3. `_empty_analysis`         连数据都没有时的空壳结构

设计原则（对应 PRODUCT.md）：
  * 先给判断，再给证据，再给原文：所有结论都要能回到新闻或市场数据；
  * 时间、来源、失败状态可见：返回值带 _market_as_of / _market_sources；
  * AI 只归纳已有信息，不给买卖建议，只给观察框架与验证条件。
"""

import json
import re
import time
from collections import Counter

import requests

import llm_client
from config import (
    DOUBAO_API_URL,
    DOUBAO_API_KEY,
    DOUBAO_MODEL,
    DOUBAO_THINKING,
    DOUBAO_TIMEOUT,
    MAX_NEWS_CHARS,
)

_REMOTE_DISABLED_UNTIL = 0.0

# ============================================================
# System Prompt
# ============================================================
SYSTEM_PROMPT = """你是一位资深 A 股市场策略分析师。你的任务是把「盘前/盘中新闻」与「实时市场数据」交叉验证后，输出一份**综合**研判报告，而不是只做新闻摘要。

## 你必须遵守的规则
1. 只使用我提供的数据。任何我没有提供的数字（板块涨跌幅、资金额、点位、个股代码）必须填 null 或省略，**绝对不许编造**。
2. 结论必须可追溯：每条判断都要说明它来自哪条新闻或哪项市场数据。
3. 核心工作是**交叉验证**：新闻说利好某个方向，就去市场数据里看那个板块/指数是否真的在涨、是否真有资金流入。一致就是"已确认"，不一致就是"相反"，没有对应数据就是"未确认"。市场用真金白银投的票比新闻标题更可信。
4. 不给出买入/卖出/加仓/减仓等操作建议，只给"观察框架 + 验证条件 + 触发信号"。
5. 数据缺失时明确说缺失，不要用常识补足。

## 分析维度（逐个完成）
1. **综合市场情绪**：综合消息面、资金面、市场宽度、外盘四个维度给出偏多/偏空/中性，并用 -100~100 打分。
2. **综合研判**（comprehensive_summary）：200~400 字，把新闻、指数、市场宽度、资金流向、板块轮动、外盘串成一条完整逻辑链，说清"今天市场的主要矛盾是什么"。
3. **市场环境**：趋势、风险偏好、流动性、风格四个标签 + 依据。
4. **市场宽度解读**：上涨/下跌家数、涨跌分布、涨停/跌停/炸板率说明什么。
5. **资金面**：主力净流入/流出前列板块，资金是在进攻还是防守。
6. **指数技术位置**：主要指数位置、关键点位、量能变化。
7. **新闻→板块联动验证**（news_sector_linkage）：挑选最重要的 4~8 条新闻，列出对应板块，并**对照真实板块涨跌幅**给出"已确认/部分确认/未确认/相反"。
8. **盘前要闻**（pre_market_headlines）：最多 10 条，标注影响方向和置信度。
9. **利好/利空因素**：列出受影响板块与证据强度。
10. **国际市场**：美股、欧洲、亚太隔夜表现与全球重大事件；没有数据就填 null。
11. **政策动态**：政策内容、来源、影响板块。
12. **热点板块**（sector_hotspots）：结合真实板块涨跌幅给出板块、催化剂、强度、**驱动类型（消息驱动/资金驱动/消息+资金共振/补涨）**、持续性。
13. **板块轮动**（sector_rotation）：领涨、领跌、轮动逻辑。
14. **情景推演**（scenarios）：乐观/中性/悲观三档，每档给出概率、触发信号、对指数的含义、相关板块。
15. **风险提示**：每条都带触发条件；并给出整体风险等级。
16. **今日重点核对事项**。
17. **关注标的**（watchlist）：从市场数据里真实出现的领涨股中挑选，说明关注理由和触发条件；没有就填空数组。

## 输出格式
严格输出 JSON，不要有任何其他文字、不要用 markdown 代码块：

{
  "market_sentiment": "偏多|偏空|中性|无法判断",
  "sentiment_score": 0,
  "confidence": 3,
  "sentiment_reason": "一句话结论，必须同时包含消息面、市场宽度/资金面、外盘三类依据",
  "comprehensive_summary": "200-400字综合研判，串起新闻/指数/宽度/资金/板块/外盘，点明主要矛盾",
  "market_environment": {"trend": "上行|震荡|下行", "risk_appetite": "回暖|中性|收缩", "liquidity": "充裕|中性|偏紧", "style": "大盘价值|中小盘成长|主题炒作|防御", "note": "判断依据"},
  "breadth_reading": "对涨跌家数、涨跌分布、涨停跌停炸板率的解读",
  "capital_flow": {"summary": "资金面总体判断", "net_inflow_sectors": ["净流入居前板块"], "net_outflow_sectors": ["净流出居前板块"], "signal": "进攻|中性|防守"},
  "technical_position": {"index_view": "主要指数位置描述", "key_levels": ["关键点位"], "volume_note": "量能变化描述"},
  "news_sector_linkage": [
    {"news": "新闻标题", "sectors": ["板块"], "expectation": "该消息对应的方向预期", "market_confirmation": "已确认|部分确认|未确认|相反", "evidence": "市场实际表现数据", "note": "结论"}
  ],
  "pre_market_headlines": [{"title": "标题", "summary": "一句话摘要", "impact": "利多|利空|中性", "confidence": 5, "sectors": ["受影响板块"]}],
  "bullish_factors": [{"factor": "利好因素", "source": "来源", "sectors_affected": ["板块"], "evidence_strength": 4}],
  "bearish_factors": [{"factor": "利空因素", "source": "来源", "sectors_affected": ["板块"], "evidence_strength": 4}],
  "international_markets": {"us_market": null, "europe_market": null, "asia_overnight": null, "key_global_events": []},
  "policy_developments": [{"policy": "政策内容", "source": "来源", "sectors_affected": ["板块"]}],
  "sector_hotspots": [{"sector": "板块", "catalyst": "催化剂", "strength": "强|中|弱", "driver_type": "消息驱动|资金驱动|消息+资金共振|补涨", "board_change_pct": null, "persistence": "强|中|弱", "note": "说明"}],
  "sector_rotation": {"leading": ["领涨板块"], "lagging": ["领跌板块"], "rotation_logic": "轮动逻辑"},
  "scenarios": [{"name": "乐观|中性|悲观", "probability": "高|中|低", "trigger": "触发/验证信号", "market_implication": "对指数的含义", "sectors": ["相关板块"]}],
  "risk_warnings": ["风险提示（含触发条件）"],
  "risk_level": "低|中|高",
  "key_focus_today": ["今日重点核对事项"],
  "watchlist": [{"name": "名称", "code": "代码", "reason": "关注理由", "trigger": "触发条件"}],
  "cross_validation": {"confirmed": ["被市场数据证实的判断"], "contradicted": ["与市场数据矛盾的判断"], "gaps": ["缺少数据无法验证的判断"]}
}

注意 sector_hotspots 里的 board_change_pct 必须直接来自我提供的板块数据；如果该板块不在数据里，填 null。同理 watchlist 里的 code 必须来自我提供的个股数据。"""


# ============================================================
# Prompt 构造
# ============================================================

_SOURCE_LABELS = {
    "flash_news": "东财7x24快讯",
    "economic_calendar": "宏观经济日历",
    "cls_telegraph": "财联社电报",
    "main_news": "A股要闻",
    "cctv_news": "央视新闻",
}


def _iter_raw_news(raw_news: dict) -> list[dict]:
    """按来源顺序扁平化新闻，保留来源标签。"""
    items: list[dict] = []
    for key, label in _SOURCE_LABELS.items():
        for item in raw_news.get(key, []) or []:
            items.append({**item, "_category": label})
    return items


def _format_news_for_prompt(raw_news: dict) -> str:
    """将新闻压缩为 prompt 用的 JSON 文本，受 MAX_NEWS_CHARS 限制。"""
    all_items: list[dict] = []
    total_chars = 0
    for item in _iter_raw_news(raw_news):
        entry = {
            "category": item.get("_category", ""),
            "title": item.get("title", ""),
            "content": str(item.get("content", ""))[:150],
            "time": item.get("time", ""),
        }
        text = json.dumps(entry, ensure_ascii=False)
        if total_chars + len(text) > MAX_NEWS_CHARS:
            break
        all_items.append(entry)
        total_chars += len(text)
    return json.dumps(all_items, ensure_ascii=False, indent=1)


def _format_market_for_prompt(market_context: dict | None) -> str:
    """将市场数据压缩为 prompt 文本。"""
    if not market_context:
        return "（本次没有可用的实时市场数据，请把所有需要市场数据的字段填 null 或空数组，并在结论中说明数据缺失）"
    try:
        from services import market_service

        return market_service.compact_market_context(market_context)
    except Exception as exc:  # noqa: BLE001
        print(f"  [Analyzer] 市场上下文压缩失败({exc})，直接序列化")
        return json.dumps(market_context, ensure_ascii=False, default=str)[:4000]


def build_prompt(raw_news: dict, market_context: dict | None) -> str:
    news_json = _format_news_for_prompt(raw_news)
    market_json = _format_market_for_prompt(market_context)
    return (
        f"{SYSTEM_PROMPT}\n\n"
        f"## 一、实时市场数据（截至 {((market_context or {}).get('as_of') or '未知时间')}）\n"
        f"```json\n{market_json}\n```\n\n"
        f"## 二、盘前/盘中财经新闻\n"
        f"```json\n{news_json}\n```\n\n"
        f"请按系统提示的要求，先做新闻与市场数据的交叉验证，再输出完整 JSON。"
    )


# ============================================================
# 豆包 API
# ============================================================

def _describe_api_error(resp) -> str:
    """把火山方舟的错误响应翻成一句人话。

    方舟的 4xx 响应体形如：
        {"error": {"code": "AccountOverdueError",
                   "message": "The request failed because your account has an overdue balance.",
                   "type": "Forbidden"}}
    只把这串东西原样抛出去，用户看到的是英文长句，不知道要做什么。
    这里按 code 给出「原因 + 该去哪儿处理」。
    """
    code = ""
    message = ""
    try:
        body = resp.json()
        err = body.get("error") if isinstance(body, dict) else None
        if isinstance(err, dict):
            code = str(err.get("code") or "")
            message = str(err.get("message") or "")
        elif isinstance(body, dict):
            code = str(body.get("code") or "")
            message = str(body.get("message") or "")
    except Exception:
        message = (resp.text or "").strip()[:200]

    hint = {
        "AccountOverdueError": "火山引擎账户余额不足（欠费），请到「费用中心 → 充值」后重试",
        "InvalidApiKey": "API Key 无效或已被删除，请到方舟控制台重新生成并更新 backend/.env 的 DOUBAO_API_KEY",
        "AuthenticationError": "鉴权失败，请核对 DOUBAO_API_KEY 是否属于当前账号",
        "ModelNotOpen": "该模型未开通，请到方舟控制台「开通管理」开通对应模型",
        "ModelNotFound": "模型名不存在，请核对 DOUBAO_MODEL（当前用的是 doubao-seed-2-0-pro-260215）",
        "SetLimitExceeded": "触发限流，请降低调用频率或提升配额",
        "RateLimitExceeded": "触发限流，请稍后重试",
        "InvalidParameter": "请求参数不合法，请核对 DOUBAO_ENDPOINT 与 DOUBAO_MODEL 是否匹配",
    }.get(code)

    if hint:
        return f"HTTP {resp.status_code} {code}：{hint}"
    detail = code or message or f"HTTP {resp.status_code}"
    if message and message != code:
        detail = f"{detail} / {message}"
    return detail[:300]


def call_doubao_api(prompt_text: str) -> str:
    """调一次模型，返回原始响应文本。

    2026-11-02 改造：不再直连火山方舟，统一走 llm_client。
    原因：豆包账号欠费 403，且模型已 Retiring；而 NEWS / 简报 和 AI 精选
    原本是两条独立代码路径，只改 AI 精选会让「新闻分析」继续 403 降级。
    现在两者共用 LLM_* 配置，换供应商只改 .env 一处。

    保留本函数名是为了不破坏既有调用方与测试。
    """
    return llm_client.chat(prompt_text, max_tokens=6000)


def _extract_json(text: str) -> dict:
    """
    多级 JSON 提取：
    1. 直接 json.loads
    2. 从 ```json ... ``` 代码块提取
    3. 从 ``` ... ``` 代码块提取
    4. 正则匹配 { ... } 最外层
    """
    text = text.strip()

    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    m = re.search(r"```json\s*([\s\S]*?)```", text)
    if m:
        try:
            return json.loads(m.group(1).strip())
        except json.JSONDecodeError:
            pass

    m = re.search(r"```\s*([\s\S]*?)```", text)
    if m:
        try:
            return json.loads(m.group(1).strip())
        except json.JSONDecodeError:
            pass

    m = re.search(r"\{[\s\S]*\}", text)
    if m:
        try:
            return json.loads(m.group(0))
        except json.JSONDecodeError:
            pass

    raise ValueError(f"无法从响应中提取有效JSON，原始响应前500字符: {text[:500]}")


# ============================================================
# 本地证据分析（不依赖 API Key，同时使用新闻 + 市场数据）
# ============================================================

_POSITIVE_TERMS = {
    "增长": 2, "上涨": 2, "回暖": 2, "上调": 2, "降息": 3, "降准": 3,
    "支持": 1, "利好": 3, "突破": 2, "创新高": 3, "签约": 1, "中标": 2,
    "扩产": 1, "订单": 1, "复苏": 2, "改善": 1, "放量": 1, "推进": 1,
    "提振": 2, "超预期": 2, "专项债": 2, "补贴": 1, "涨停": 2, "净流入": 2,
}
_NEGATIVE_TERMS = {
    "下滑": 2, "下调": 2, "下跌": 2, "走弱": 2, "亏损": 3, "风险": 2,
    "监管": 1, "处罚": 2, "暴跌": 3, "关税": 2, "制裁": 2, "冲突": 2,
    "失业": 2, "通胀": 1, "违约": 3, "减产": 1, "警示": 2, "不及预期": 2,
    "减持": 2, "流出": 1, "压力": 1, "高位回落": 2, "跌停": 3, "净流出": 2,
}
_SECTOR_TERMS = {
    "人工智能": ["AI", "人工智能", "大模型", "算力", "机器人", "智能体"],
    "半导体": ["半导体", "芯片", "光刻", "集成电路", "存储", "晶圆"],
    "新能源": ["锂电", "电池", "光伏", "储能", "新能源", "风电"],
    "医药": ["医药", "创新药", "医疗器械", "生物医药", "疫苗", "CXO"],
    "金融": ["银行", "券商", "证券", "保险", "信贷", "利率", "降准", "降息"],
    "地产基建": ["房地产", "地产", "基建", "保障房", "城中村", "建筑"],
    "消费": ["消费", "零售", "白酒", "旅游", "家电", "食品饮料", "免税"],
    "军工": ["军工", "国防", "航空航天", "兵器", "船舶"],
    "通信": ["通信", "光模块", "光通信", "5G", "6G", "卫星", "光纤"],
    "有色资源": ["有色", "铜", "铝", "黄金", "稀土", "锂矿", "煤炭", "石油"],
    "汽车": ["汽车", "整车", "智能驾驶", "零部件", "充电桩"],
    "传媒游戏": ["传媒", "游戏", "影视", "短剧", "出版"],
}

_POLICY_TERMS = ("政策", "国务院", "央行", "发改委", "财政部", "监管", "证监会", "工信部", "国常会")
_INTL_TERMS = ("美股", "标普", "纳指", "道指", "欧洲", "日经", "亚太", "海外", "美联储", "非农", "原油", "黄金")


def _local_items(raw_news: dict) -> list[dict]:
    """扁平化并去重新闻，保留来源，避免同一快讯重复计分。"""
    items: list[dict] = []
    seen: set[str] = set()
    for item in _iter_raw_news(raw_news):
        title = str(item.get("title", "")).strip()
        content = str(item.get("content", "")).strip()
        text = f"{title} {content}".strip()
        if not text:
            continue
        dedupe_key = re.sub(r"\s+", "", title or content[:80])
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        items.append({**item, "title": title or content[:80], "content": content, "_text": text})
    return items


def _term_score(text: str, terms: dict[str, int]) -> int:
    return sum(weight for term, weight in terms.items() if term in text)


def _matched_sectors(text: str) -> list[str]:
    return [name for name, terms in _SECTOR_TERMS.items() if any(t in text for t in terms)]


# ------------------------------------------------------------
# 市场数据读取辅助
# ------------------------------------------------------------

def _market_indices(market: dict | None) -> list[dict]:
    return (market or {}).get("indices") or []


def _market_breadth(market: dict | None) -> dict:
    return (market or {}).get("breadth") or {}


def _market_emotion(market: dict | None) -> dict:
    return (market or {}).get("emotion") or {}


def _board_lookup(market: dict | None) -> dict[str, dict]:
    """把所有出现的板块按名称索引，便于新闻→板块联动时取真实涨跌幅。"""
    lookup: dict[str, dict] = {}
    if not market:
        return lookup
    for key in (
        "top_industry_boards", "bottom_industry_boards", "top_concept_boards",
        "top_inflow_boards", "top_outflow_boards",
    ):
        for board in market.get(key) or []:
            name = str(board.get("name") or "").strip()
            if name and name not in lookup:
                lookup[name] = board
    return lookup


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _blend_sentiment(news_score: int, market: dict | None) -> tuple[str, int]:
    """
    把新闻关键词得分与市场数据合成综合情绪分（-100~100）。

    权重：市场宽度 50% + 指数表现 30% + 新闻关键词 20%。
    市场宽度是 A 股情绪最直接的温度计，因此权重最高。
    """
    breadth = _market_breadth(market)
    indices = _market_indices(market)

    parts: list[tuple[float, float]] = []  # (分值, 权重)

    up_ratio = breadth.get("up_ratio")
    if isinstance(up_ratio, (int, float)):
        parts.append((_clamp((float(up_ratio) - 50) * 1.6, -100, 100), 0.5))

    changes = [i.get("change_pct") for i in indices if isinstance(i.get("change_pct"), (int, float))]
    if changes:
        avg = sum(changes) / len(changes)
        parts.append((_clamp(avg * 20, -100, 100), 0.3))

    if news_score:
        parts.append((_clamp(news_score * 2.5, -100, 100), 0.2))

    if not parts:
        return "无法判断", 0

    total_weight = sum(w for _, w in parts)
    score = round(sum(v * w for v, w in parts) / total_weight)
    score = int(_clamp(score, -100, 100))

    if score >= 20:
        sentiment = "偏多"
    elif score <= -20:
        sentiment = "偏空"
    else:
        sentiment = "中性"
    return sentiment, score


def _confidence_from(parts: int) -> int:
    """本地模式的置信度上限压到 4：规则法不应给出与模型同级的置信度。"""
    return int(_clamp(1 + parts, 1, 4))


def _local_analysis(
    raw_news: dict,
    market_context: dict | None = None,
    provider_error: str = "",
) -> dict:
    """
    基于规则、关键词与真实市场数据的可解释综合分析。

    即使没有外部模型，也会用真实板块涨跌幅去验证新闻方向，
    因此结论同样是「新闻 + 市场」两条腿，而不是纯关键词打分。
    """
    items = _local_items(raw_news)
    market = market_context or {}
    indices = _market_indices(market)
    breadth = _market_breadth(market)
    emotion = _market_emotion(market)
    boards = _board_lookup(market)

    if not items and not indices:
        return _empty_analysis("当前没有可分析的新闻与市场数据证据", provider_error, market)

    # ---------- 新闻打分 ----------
    scored: list[tuple[float, dict, int, list[str]]] = []
    sector_scores: Counter = Counter()
    raw_bullish: list[tuple[int, dict, list[str]]] = []
    raw_bearish: list[tuple[int, dict, list[str]]] = []
    policy_items: list[dict] = []
    international: list[str] = []

    for item in items:
        text = item["_text"]
        positive = _term_score(text, _POSITIVE_TERMS)
        negative = _term_score(text, _NEGATIVE_TERMS)
        score = positive - negative
        sectors = _matched_sectors(text)
        # 新闻提到的板块，如果市场里真实存在，就带上真实涨跌幅（交叉验证的基础）
        for sector in sectors:
            board = boards.get(sector)
            weight = abs(score) + (2 if board and (board.get("change_pct") or 0) > 0 else 1)
            sector_scores[sector] += weight
        if score > 0:
            raw_bullish.append((score, item, sectors))
        elif score < 0:
            raw_bearish.append((abs(score), item, sectors))
        if any(term in text for term in _POLICY_TERMS):
            policy_items.append(
                {"policy": item["title"], "source": item.get("source", ""), "sectors_affected": sectors}
            )
        if any(term in text for term in _INTL_TERMS):
            international.append(item["title"])
        scored.append((abs(score) + (1 if sectors else 0), item, score, sectors))

    total_news_score = sum(score for _, _, score, _ in scored)
    sentiment, sentiment_score = _blend_sentiment(total_news_score, market)

    # ---------- 市场描述 ----------
    def index_change(name: str) -> float | None:
        for item in indices:
            if item.get("name") == name:
                value = item.get("change_pct")
                return float(value) if isinstance(value, (int, float)) else None
        return None

    def top_board_names(key: str, count: int = 5) -> list[str]:
        return [b.get("name", "") for b in (market.get(key) or [])[:count] if b.get("name")]

    up = breadth.get("up")
    down = breadth.get("down")
    up_ratio = breadth.get("up_ratio")
    limit_up = emotion.get("limit_up")
    limit_down = emotion.get("limit_down")
    broken_ratio = emotion.get("broken_ratio")

    # ---------- 综合研判 ----------
    summary_parts: list[str] = []
    if indices:
        sh = index_change("上证指数")
        cyb = index_change("创业板指")
        if sh is not None:
            summary_parts.append(f"上证指数{sh:+.2f}%")
        if cyb is not None:
            summary_parts.append(f"创业板指{cyb:+.2f}%")
    if isinstance(up, int) and isinstance(down, int):
        summary_parts.append(f"全市场{up}涨{down}跌")
    if isinstance(up_ratio, (int, float)):
        summary_parts.append(f"上涨占比{up_ratio}%")
    if isinstance(limit_up, int) and isinstance(limit_down, int):
        summary_parts.append(f"涨停{limit_up}家/跌停{limit_down}家")
    lead = top_board_names("top_industry_boards", 3)
    if lead:
        summary_parts.append("领涨行业为" + "、".join(lead))
    inflow_leads = top_board_names("top_inflow_boards", 3)
    if inflow_leads:
        summary_parts.append("主力资金流入居前的是" + "、".join(inflow_leads))
    if summary_parts:
        comprehensive = (
            "【市场数据】" + "，".join(summary_parts) + "。"
            f"【新闻面】去重后 {len(items)} 条新闻中识别出 {len(raw_bullish)} 条偏积极、"
            f"{len(raw_bearish)} 条偏谨慎信号。"
            "【综合】本地证据分析只做已有数据的归纳与交叉验证，"
            "不构成对后市的预测；开盘后请用成交量与板块资金流验证上述方向是否延续。"
        )
    else:
        comprehensive = (
            f"当前仅有 {len(items)} 条新闻、无可用市场行情数据，"
            "无法形成综合研判。请先确认行情数据源是否可用。"
        )

    # ---------- 市场环境 ----------
    env_note_parts: list[str] = []
    trend = "震荡"
    if isinstance(up_ratio, (int, float)):
        if up_ratio >= 65:
            trend = "上行"
            env_note_parts.append(f"上涨家数占比 {up_ratio}%，赚钱效应明显")
        elif up_ratio <= 35:
            trend = "下行"
            env_note_parts.append(f"上涨家数占比仅 {up_ratio}%，普跌格局")
        else:
            env_note_parts.append(f"上涨家数占比 {up_ratio}%，多空相对均衡")

    risk_appetite = "中性"
    if isinstance(limit_up, int) and isinstance(broken_ratio, (int, float)):
        if limit_up >= 40 and broken_ratio <= 25:
            risk_appetite = "回暖"
            env_note_parts.append(f"涨停 {limit_up} 家、炸板率 {broken_ratio}%，封板意愿较强")
        elif broken_ratio >= 45:
            risk_appetite = "收缩"
            env_note_parts.append(f"炸板率 {broken_ratio}%，追高意愿不足")
        else:
            env_note_parts.append(f"涨停 {limit_up} 家、炸板率 {broken_ratio}%")

    styles = [b.get("name", "") for b in (market.get("top_concept_boards") or [])[:4]]
    style = "主题炒作" if styles else "大盘价值"
    if styles:
        env_note_parts.append("概念活跃度靠前：" + "、".join(styles))

    market_environment = {
        "trend": trend,
        "risk_appetite": risk_appetite,
        "liquidity": "中性",
        "style": style,
        "note": "；".join(env_note_parts) if env_note_parts else "缺少行情数据，无法判断市场环境",
    }

    # ---------- 宽度解读 ----------
    if isinstance(up, int) and isinstance(down, int):
        breadth_reading = (
            f"全市场 {up} 家上涨 / {down} 家下跌"
            + (f"，上涨占比 {up_ratio}%" if isinstance(up_ratio, (int, float)) else "")
            + (f"，涨停 {limit_up} 家、跌停 {limit_down} 家" if isinstance(limit_up, int) and isinstance(limit_down, int) else "")
            + (f"，炸板率 {broken_ratio}%" if isinstance(broken_ratio, (int, float)) else "")
            + "。"
            + ("个股表现明显弱于指数，指数失真度较高，需警惕权重股护盘下的结构性走弱。" if isinstance(up_ratio, (int, float)) and up_ratio < 40 else "")
            + ("市场普涨，情绪处于较高水平。" if isinstance(up_ratio, (int, float)) and up_ratio > 65 else "")
        )
        if not breadth.get("complete", True):
            breadth_reading += "（注：部分分页抓取失败，为近似值）"
    else:
        breadth_reading = "本次未取得市场宽度数据，无法评估涨跌家数结构。"

    # ---------- 资金面 ----------
    inflow_boards = [b for b in (market.get("top_inflow_boards") or []) if b.get("main_inflow") is not None]
    outflow_boards = [b for b in (market.get("top_outflow_boards") or []) if b.get("main_inflow") is not None]

    def fmt_inflow(board: dict) -> str:
        return f"{board.get('name')}({board['main_inflow'] / 1e8:+.1f}亿)"

    if inflow_boards or outflow_boards:
        capital_summary = (
            "主力资金净流入居前：" + "、".join(fmt_inflow(b) for b in inflow_boards[:5])
            if inflow_boards
            else "未取得主力净流入数据"
        )
        if outflow_boards:
            capital_summary += "；净流出居前：" + "、".join(fmt_inflow(b) for b in outflow_boards[:3])
        signal = "进攻" if inflow_boards and (inflow_boards[0]["main_inflow"] > 0) else "防守"
        if len(inflow_boards) >= 2 and all((b["main_inflow"] or 0) > 0 for b in inflow_boards[:3]):
            signal = "进攻"
    else:
        capital_summary = "本次数据源未提供主力资金流向（可能已降级到新浪板块数据）。"
        signal = "中性"

    capital_flow = {
        "summary": capital_summary,
        "net_inflow_sectors": [b.get("name", "") for b in inflow_boards[:5]],
        "net_outflow_sectors": [b.get("name", "") for b in outflow_boards[:3]],
        "signal": signal,
    }

    # ---------- 技术位置 ----------
    sh_index = next((i for i in indices if i.get("name") == "上证指数"), None)
    if sh_index:
        levels: list[str] = []
        price = sh_index.get("price")
        change_pct = sh_index.get("change_pct")
        if isinstance(price, (int, float)) and price:
            levels.append(f"上证 {price:.0f} 点")
            levels.append(f"整数关口 {int(price // 100 * 100)} 点")
        if sh_index.get("low"):
            levels.append(f"今日低点 {sh_index['low']:.0f}")
        if sh_index.get("high"):
            levels.append(f"今日高点 {sh_index['high']:.0f}")
        amount = sh_index.get("amount")
        technical_position = {
            "index_view": (
                (f"上证指数 {price:.2f}" if isinstance(price, (int, float)) else "上证指数点位未提供")
                + (f"（{change_pct:+.2f}%）" if isinstance(change_pct, (int, float)) else "（涨跌幅未提供）")
                + "，"
                f"日内区间 {sh_index.get('low')}~{sh_index.get('high')}。"
            ),
            "key_levels": levels,
            "volume_note": (
                f"沪市成交约 {amount / 1e8:.0f} 亿元。" if isinstance(amount, (int, float)) and amount else "未取得成交额数据。"
            ),
        }
    else:
        technical_position = None

    # ---------- 新闻 → 板块联动验证 ----------
    linkage: list[dict] = []
    for _, item, score, sectors in sorted(scored, key=lambda r: r[0], reverse=True)[:8]:
        if not sectors:
            continue
        expectation = "偏多" if score > 0 else "偏空" if score < 0 else "中性"
        evidence_bits: list[str] = []
        confirmation = "未确认"
        matched_positive = matched_negative = 0
        for sector in sectors:
            board = boards.get(sector)
            if not board:
                continue
            raw_change = board.get("change_pct")
            change = raw_change if isinstance(raw_change, (int, float)) else None
            evidence_bits.append(
                f"{sector} {change:+.2f}%" if change is not None else f"{sector} 涨跌幅未提供"
            )
            if change is None:
                continue
            if (score > 0 and change > 0) or (score < 0 and change < 0):
                matched_positive += 1
            elif change != 0:
                matched_negative += 1
        if matched_positive and matched_negative:
            confirmation = "部分确认"
        elif matched_positive:
            confirmation = "已确认"
        elif matched_negative:
            confirmation = "相反"
        linkage.append(
            {
                "news": item["title"],
                "sectors": sectors,
                "expectation": expectation,
                "market_confirmation": confirmation,
                "evidence": "，".join(evidence_bits) if evidence_bits else "",
                "note": (
                    "该方向在盘中涨跌幅中得到印证。"
                    if confirmation == "已确认"
                    else "部分标的印证了该方向，但板块内部出现分化。"
                    if confirmation == "部分确认"
                    else "板块实际走势与新闻方向相反，需警惕消息已被price in。"
                    if confirmation == "相反"
                    else "本次板块排行数据中未覆盖该板块，无法验证。"
                ),
            }
        )

    confirmed = [f"{row['news']}（{row['evidence']}）" for row in linkage if row["market_confirmation"] == "已确认"]
    contradicted = [f"{row['news']}（{row['evidence']}）" for row in linkage if row["market_confirmation"] == "相反"]
    gaps = [f"{row['news']}（缺对应板块数据）" for row in linkage if row["market_confirmation"] == "未确认"]

    # ---------- 要闻 ----------
    headlines = []
    for _, item, score, sectors in sorted(scored, key=lambda row: row[0], reverse=True)[:8]:
        impact = "利多" if score > 0 else "利空" if score < 0 else "中性"
        confidence = min(5, max(1, abs(score) + (1 if item.get("source") in ("财联社", "东财7x24") else 0)))
        headlines.append(
            {
                "title": item["title"],
                "summary": (item["content"][:120] or item["title"]),
                "impact": impact,
                "confidence": confidence,
                "sectors": sectors,
                "source": item.get("source", ""),
            }
        )

    def factor_rows(rows, label: str) -> list[dict]:
        result = []
        for score, item, sectors in sorted(rows, key=lambda row: row[0], reverse=True)[:5]:
            result.append(
                {
                    "factor": item["title"],
                    "source": item.get("source", ""),
                    "sectors_affected": sectors,
                    "evidence_strength": min(5, max(1, score)),
                }
            )
        return result

    # ---------- 热点板块：以真实市场数据为主 ----------
    hotspots: list[dict] = []
    for board in (market.get("top_industry_boards") or [])[:6]:
        name = board.get("name", "")
        change = board.get("change_pct")
        inflow = board.get("main_inflow")
        # 找一条相关新闻作为催化剂
        catalyst = next(
            (item["title"] for item in items if name and name in item["_text"]),
            "",
        )
        if not catalyst:
            for generic, terms in _SECTOR_TERMS.items():
                if any(t in name for t in terms):
                    catalyst = next((i["title"] for i in items if generic and generic in i["_text"]), "")
                    if catalyst:
                        break
        has_inflow = isinstance(inflow, (int, float))
        driven = "资金驱动" if has_inflow and inflow > 0 else "消息驱动"
        if catalyst and has_inflow and inflow > 0:
            driven = "消息+资金共振"
        if not catalyst and has_inflow and inflow <= 0:
            driven = "补涨"
        strength = (
            "强" if isinstance(change, (int, float)) and change >= 3
            else "中" if isinstance(change, (int, float)) and change >= 1
            else "弱"
        )
        hotspots.append(
            {
                "sector": name,
                "catalyst": catalyst or "未在本次新闻中找到直接催化，主要为盘面资金推动",
                "strength": strength,
                "driver_type": driven,
                "board_change_pct": change,
                "board_code": board.get("code", ""),
                "persistence": "强" if isinstance(change, (int, float)) and change >= 3 and isinstance(inflow, (int, float)) and inflow > 0 else "中",
                "note": (
                    (f"板块 {change:+.2f}%" if isinstance(change, (int, float)) else "板块涨跌幅未提供")
                    + (f"，主力净流入 {inflow / 1e8:+.2f} 亿元" if inflow is not None else "")
                    + (f"，{board.get('up_count')}涨{board.get('down_count')}跌" if board.get("up_count") is not None else "")
                    + (f"，领涨 {board.get('leader_name')} {board.get('leader_change_pct')}%" if board.get("leader_name") else "")
                ),
            }
        )
    if not hotspots:
        hotspots = [
            {"sector": sector, "catalyst": f"相关关键词在 {count} 条信号中出现",
             "strength": "中" if count >= 2 else "弱", "driver_type": "消息驱动",
             "board_change_pct": None, "persistence": "弱", "note": "无对应板块行情数据"}
            for sector, count in sector_scores.most_common(5)
        ]

    # ---------- 板块轮动 ----------
    lagging = [b.get("name", "") for b in (market.get("bottom_industry_boards") or [])[:4]]
    sector_rotation = {
        "leading": [b.get("name", "") for b in (market.get("top_industry_boards") or [])[:5]],
        "lagging": lagging,
        "rotation_logic": (
            "本轮强势方向集中在 " + "、".join(top_board_names("top_industry_boards", 4))
            + ("；资金同时从 " + "、".join(lagging) + " 等板块流出，呈现结构性而非全面性行情。"
               if lagging else "。")
        ) if (market.get("top_industry_boards") or lagging) else "缺少板块数据，无法判断轮动。",
    }

    # ---------- 情景推演 ----------
    def scenario_sectors() -> list[str]:
        return top_board_names("top_industry_boards", 3)

    scenarios = [
        {
            "name": "乐观",
            "probability": "中",
            "trigger": (
                f"上证指数收复今日高点 {sh_index['high']:.0f} 点且成交额放大"
                if sh_index and sh_index.get("high")
                else "指数收复当日高点且成交额放大"
            ),
            "market_implication": "领涨板块扩散、下跌家数明显减少，则今日调整可能只是一日波动。",
            "sectors": scenario_sectors(),
        },
        {
            "name": "中性",
            "probability": "高",
            "trigger": "指数在今日区间内震荡，涨跌家数结构无明显改善",
            "market_implication": "维持结构性行情，资金继续在少数强势板块中轮动。",
            "sectors": scenario_sectors(),
        },
        {
            "name": "悲观",
            "probability": "中",
            "trigger": (
                f"上证指数跌破今日低点 {sh_index['low']:.0f} 点"
                if sh_index and sh_index.get("low")
                else "指数跌破当日低点"
            ),
            "market_implication": "若下跌家数继续扩大且炸板率上升，需防范普跌加速。",
            "sectors": [],
        },
    ]

    # ---------- 风险 ----------
    risks: list[str] = []
    if isinstance(up_ratio, (int, float)) and up_ratio < 40:
        risks.append(
            f"个股赚钱效应弱（上涨占比仅 {up_ratio}%）：指数若依靠权重股维持，个股可能继续走弱，"
            "需观察开盘后半小时涨跌家数是否改善。"
        )
    if isinstance(broken_ratio, (int, float)) and broken_ratio >= 40:
        risks.append(f"炸板率偏高（{broken_ratio}%）：短线追高风险大，注意高位股回落。")
    if raw_bearish:
        risks.append(f"存在 {len(raw_bearish)} 条偏谨慎新闻信号，开盘后先观察是否出现量价背离。")
    if not raw_news.get("economic_calendar"):
        risks.append("经济日历没有返回数据，宏观事件窗口需要手动补查。")
    if not international:
        risks.append("未识别到明确的隔夜外盘信息，不对外部市场方向做推断。")
    if not indices:
        risks.append("行情数据源不可用，本报告缺少市场维度验证，仅代表新闻面。")
    if not risks:
        risks.append("当前未识别到高强度风险信号，仍需结合开盘成交和指数走势确认。")

    risk_level = "高" if len(risks) >= 3 else "中" if len(risks) >= 2 else "低"

    # ---------- 关注标的：只取真实出现的领涨股 ----------
    watchlist: list[dict] = []
    for board in (market.get("top_industry_boards") or [])[:5]:
        if not board.get("leader_name"):
            continue
        watchlist.append(
            {
                "name": board.get("leader_name", ""),
                "code": board.get("leader_code", ""),
                "reason": (
                    f"{board.get('name')} 板块领涨"
                    f"（板块 {board.get('change_pct'):+.2f}%）"
                    if isinstance(board.get("change_pct"), (int, float))
                    else f"{board.get('name')} 板块领涨，板块涨跌幅未提供"
                ) + (
                    f"，该股 {board.get('leader_change_pct')}%"
                    if board.get("leader_change_pct") is not None
                    else ""
                ),
                "trigger": "观察能否维持强势并带动板块内其他个股跟涨；若板块资金转为净流出则降低关注度。",
            }
        )
    for stock in (market.get("gainers") or [])[:3]:
        if any(w["code"] == stock.get("code") for w in watchlist):
            continue
        watchlist.append(
            {
                "name": stock.get("name", ""),
                "code": stock.get("code", ""),
                "reason": (
                    f"全市场涨幅榜前列（{stock.get('change_pct'):+.2f}%）"
                    if isinstance(stock.get("change_pct"), (int, float))
                    else "全市场涨幅榜前列（涨跌幅未提供）"
                ),
                "trigger": "关注是否属于有持续催化剂的板块，避免单纯高位追涨。",
            }
        )

    # ---------- 数据源状态 ----------
    source_status = (market.get("sources") or [])
    index_count = len(indices)
    board_count = len(market.get("top_industry_boards") or [])
    evidence_parts = (1 if items else 0) + (1 if index_count else 0) + (1 if board_count else 0) + (1 if breadth else 0)

    result = _empty_analysis("", provider_error, market)
    result.update(
        {
            "market_sentiment": sentiment,
            "sentiment_score": sentiment_score,
            "confidence": _confidence_from(evidence_parts),
            "sentiment_reason": (
                f"本地证据分析：新闻方向分 {total_news_score:+d}"
                + (
                    f"，{index_count} 个指数平均涨跌 "
                    f"{sum(i.get('change_pct') for i in indices if isinstance(i.get('change_pct'), (int, float))) / index_count:+.2f}%"
                    if index_count else ""
                )
                + (f"，上涨家数占比 {up_ratio}%" if isinstance(up_ratio, (int, float)) else "")
                + f"，综合得分 {sentiment_score:+d}，仅作为观察线索。"
            ),
            "comprehensive_summary": comprehensive,
            "market_environment": market_environment,
            "breadth_reading": breadth_reading,
            "capital_flow": capital_flow,
            "technical_position": technical_position,
            "news_sector_linkage": linkage,
            "cross_validation": {"confirmed": confirmed, "contradicted": contradicted, "gaps": gaps},
            "pre_market_headlines": headlines,
            "bullish_factors": factor_rows(raw_bullish, "利好"),
            "bearish_factors": factor_rows(raw_bearish, "利空"),
            "policy_developments": policy_items[:6],
            "sector_hotspots": hotspots,
            "sector_rotation": sector_rotation,
            "scenarios": scenarios,
            "risk_warnings": risks,
            "risk_level": risk_level,
            "key_focus_today": [
                "开盘后核对新闻方向是否得到指数和成交量确认",
                "查看领涨板块能否获得主力资金持续净流入",
                "对未提供数据的外盘和经济事件保持空缺，不做补猜",
            ],
            "watchlist": watchlist[:6],
            "international_markets": {
                "us_market": None,
                "europe_market": None,
                "asia_overnight": None,
                "key_global_events": international[:5],
            },
            "is_fallback": False,
            "analysis_mode": "local-evidence",
            "market_as_of": market.get("as_of", ""),
            "market_sources": source_status,
        }
    )
    return result


def _normalize_ai_fields(analysis: dict) -> dict:
    """
    规范化模型输出，修正常见越界与类型问题。

    实测模型会把 confidence 写成 8、把 sentiment_score 写成字符串等，
    这里统一夹取到约定范围，保证前端可以安全渲染。
    """
    result = dict(analysis)

    score = result.get("sentiment_score")
    try:
        result["sentiment_score"] = int(max(-100, min(100, float(score))))
    except (TypeError, ValueError):
        result["sentiment_score"] = 0

    confidence = result.get("confidence")
    try:
        result["confidence"] = int(max(1, min(5, float(confidence))))
    except (TypeError, ValueError):
        result["confidence"] = 3

    if not result.get("market_sentiment"):
        result["market_sentiment"] = "无法判断"
    if result.get("risk_level") not in ("低", "中", "高"):
        result["risk_level"] = ""

    for key in ("pre_market_headlines", "bullish_factors", "bearish_factors", "policy_developments",
                "sector_hotspots", "risk_warnings", "key_focus_today", "news_sector_linkage",
                "scenarios", "watchlist"):
        value = result.get(key)
        if value is None:
            result[key] = []
        elif isinstance(value, str):
            result[key] = [value]
        elif not isinstance(value, list):
            result[key] = []

    return result


def _empty_analysis(reason: str, provider_error: str = "", market_context: dict | None = None) -> dict:
    result = {
        "market_sentiment": "无法判断",
        "sentiment_reason": reason,
        "sentiment_score": 0,
        "confidence": 1,
        "comprehensive_summary": reason,
        "market_environment": None,
        "breadth_reading": "",
        "capital_flow": None,
        "technical_position": None,
        "news_sector_linkage": [],
        "cross_validation": None,
        "sector_rotation": None,
        "scenarios": [],
        "pre_market_headlines": [],
        "bullish_factors": [],
        "bearish_factors": [],
        "international_markets": None,
        "policy_developments": [],
        "sector_hotspots": [],
        "risk_warnings": ["证据不足，暂不形成方向判断"],
        "risk_level": "",
        "key_focus_today": [],
        "watchlist": [],
        "is_fallback": False,
        "analysis_mode": "local-evidence",
        "market_as_of": ((market_context or {}).get("as_of") or ""),
        "market_sources": ((market_context or {}).get("sources") or []),
    }
    if provider_error:
        result["provider_error"] = provider_error
    return result


def _merge_ai_result(analysis: dict, market_context: dict | None) -> dict:
    """
    用本地结构补全模型可能漏掉的字段，并写入市场数据来源信息。

    这样前端可以无条件按固定结构渲染，不会因为模型少输出一个 key 而崩。
    """
    template = _empty_analysis("", "", market_context)
    merged = dict(template)
    merged.update(_normalize_ai_fields(analysis))
    merged["is_fallback"] = False
    # 以前这里写死 "doubao"，前端据此显示「豆包综合分析」。
    # 换成 workbuddy 之后那句话就撒谎了，所以改成中性的 "model"，
    # 真实供应商放 llm_provider，由前端翻译成人话。
    merged["analysis_mode"] = "model"
    merged["llm_provider"] = llm_client.provider_name()
    merged["market_as_of"] = (market_context or {}).get("as_of", "")
    merged["market_sources"] = (market_context or {}).get("sources") or []
    return merged


# ============================================================
# 主入口
# ============================================================

def analyze_news(
    raw_news: dict,
    market_context: dict | None = None,
    include_breadth: bool = True,
) -> dict:
    """
    对「新闻 + 实时市场数据」做综合分析，返回结构化结果。

    Args:
        raw_news: news_fetcher.fetch_all_news() 的返回值
        market_context: build_market_context() 的结果；为 None 时自动抓取
        include_breadth: 自动抓取时是否包含全市场宽度（较慢）

    Returns:
        分析结果 dict，字段见 SYSTEM_PROMPT。
        模型不可用时降级为本地证据分析（同样包含市场数据维度）。
    """
    global _REMOTE_DISABLED_UNTIL

    # 市场数据独立抓取，失败不影响新闻分析
    if market_context is None:
        try:
            from services import market_service

            market_context = market_service.build_market_context(include_breadth=include_breadth)
            print(
                f"  [Analyzer] 市场数据就绪: {len(market_context.get('indices') or [])} 指数, "
                f"{len(market_context.get('top_industry_boards') or [])} 领涨板块, "
                f"as_of={market_context.get('as_of')}"
            )
        except Exception as exc:  # noqa: BLE001
            print(f"  [Analyzer] 市场数据抓取失败（继续仅用新闻分析）: {exc}")
            market_context = {}

    if raw_news.get("total_items", 0) == 0 and not (market_context or {}).get("indices"):
        return _empty_analysis("今日暂无新闻与行情数据", "", market_context)

    if not llm_client.is_configured():
        print(f"  [Analyzer] 外部模型未配置（{llm_client.provider_name()}），使用本地证据分析")
        return _local_analysis(
            raw_news, market_context, f"外部模型未配置（{llm_client.provider_name()}），已切换本地证据分析"
        )

    if time.monotonic() < _REMOTE_DISABLED_UNTIL:
        wait_s = int(_REMOTE_DISABLED_UNTIL - time.monotonic())
        print(f"  [Analyzer] 外部模型此前鉴权失败，暂停调用 {wait_s}s")
        return _local_analysis(
            raw_news,
            market_context,
            f"外部模型此前返回鉴权失败，已暂停调用约 {wait_s} 秒",
        )

    prompt = build_prompt(raw_news, market_context)
    print(f"  [Analyzer] prompt {len(prompt)} 字符（含市场数据）")

    analysis: dict | None = None
    try:
        print(f"  Calling LLM API ({llm_client.provider_name()})...")
        response_text = call_doubao_api(prompt)
        analysis = _extract_json(response_text)
        if not isinstance(analysis, dict):
            raise ValueError("模型返回的不是 JSON 对象")
        print(f"  AI analysis done ({len(response_text)} chars)")
        return _merge_ai_result(analysis, market_context)

    except UnicodeEncodeError:
        # print() 因控制台编码失败，但分析本身已成功
        if analysis is not None:
            return _merge_ai_result(analysis, market_context)
        return _local_analysis(raw_news, market_context, "控制台编码异常，已切换本地证据分析")
    except RuntimeError as e:
        # llm_client.chat() 把所有 HTTP 失败都翻成 RuntimeError，
        # 文案已是人话（欠费 / Key 无效 / 限流…）。这里只负责降级，不能冒泡成 500。
        # 鉴权类错误要冷却一段时间，避免每次点按钮都白等一次网络往返。
        msg = str(e)
        print(f"  [LLM] {msg}; switching to local evidence analysis")
        if ("401" in msg) or ("403" in msg) or ("unauthorized" in msg.lower()) or ("API Key" in msg):
            _REMOTE_DISABLED_UNTIL = time.monotonic() + 600
        return _local_analysis(raw_news, market_context, f"外部模型请求失败（{msg}）")
    except requests.exceptions.Timeout:
        print("  [LLM] API timeout, switching to local evidence analysis")
        return _local_analysis(raw_news, market_context, "外部模型超时")
    except requests.exceptions.RequestException as e:
        print(f"  [LLM] API error: {e}; switching to local evidence analysis")
        if getattr(e.response, "status_code", None) in (401, 403):
            _REMOTE_DISABLED_UNTIL = time.monotonic() + 600
        return _local_analysis(raw_news, market_context, f"外部模型请求失败（{e}）")
    except ValueError as e:
        print(f"  [LLM] JSON parse failed: {e}; switching to local evidence analysis")
        return _local_analysis(raw_news, market_context, f"外部模型返回格式无效（{e}）")


def _fallback_result(raw_news: dict, error: str) -> dict:
    """兼容旧调用方：失败时返回本地证据分析。"""
    return _local_analysis(raw_news, None, error)


if __name__ == "__main__":
    from datetime import date
    from news_fetcher import fetch_all_news

    print("=" * 62)
    print("  综合分析自测：news_fetcher + market_service + 豆包")
    print("=" * 62)

    raw = fetch_all_news(date.today())
    result = analyze_news(raw)
    print("\n" + json.dumps(result, ensure_ascii=False, indent=2)[:6000])
