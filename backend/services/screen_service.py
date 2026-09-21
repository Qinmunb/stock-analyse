# -*- coding: utf-8 -*-
"""
AI 选股服务 — 自然语言解析 + 服务端行情筛选（新浪数据源）

链路: NL(豆包/本地规则) -> 解析条件 -> 新浪全市场行情池(按市值分页)
     -> 名称/数值过滤 -> 排序 -> limit 截断 -> 返回结构化结果

说明: 东财 push2 接口在当前网络不可达（连接被远端重置），
行情数据改用新浪 Market_Center 列表接口；个股字段含
trade/changepercent/per/pb/mktcap，mktcap 单位为万元。
"""

import json
import re
import time
import requests
from concurrent.futures import ThreadPoolExecutor

from doubao_analyzer import call_doubao_api, _extract_json

SINA_HEADERS = {
    "Referer": "https://finance.sina.com.cn/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
}
SINA_LIST_URL = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData"
TENCENT_QUOTE_URL = "https://qt.gtimg.cn/q="
TENCENT_HEADERS = {"Referer": "https://finance.qq.com/"}

# 内置概念兜底表：保证常见概念题材<1s直通（无需等豆包），成分经豆包+腾讯行情双重验证。
# 即使个别代码过时/记错也无妨——腾讯行情校验会直接丢弃无效代码，不会产出假数据。
CONCEPT_FALLBACK = {
    # 磷化铟产业链：衬底(云南锗业)/化合物代工(三安光电)/InP光芯片(光迅、长光华芯、源杰)
    "磷化铟": ["sz002428", "sh600703", "sz002281", "sh688048", "sh688498"],
    # 砷化镓：衬底与器件(云南锗业、三安光电)、代工(海特高新)、化合物LED(乾照光电)
    "砷化镓": ["sz002428", "sh600703", "sz002023", "sz300102"],
}

# 字段映射: 内部逻辑字段 -> 新浪返回字段
SINA_FIELD = {
    "price": "trade",
    "change_pct": "changepercent",
    "pe_ratio": "per",
    "pb_ratio": "pb",
    "market_cap": "mktcap",
}
MAX_PAGES = 20          # 最多扫描 20 页 * 100 只 = 2000 只
PAGE_SIZE = 100
PAGE_WORKERS = 6        # 并行拉页，降低总延迟

SCREEN_SYSTEM_PROMPT = """你是A股选股专家。用户用自然语言描述选股需求，请解析为结构化查询。

板块/行业名称请保持原样（如"银行"不要变成"银行板块"）。
行业（如"银行"）填industry字段；**股票名称里通常不含词本身**的概念/题材
（如"磷化铟"成分股云南锗业）填concept字段，并把你确定属于该概念的
A股标的代码填入candidate_stocks（格式 sz002428/sh600703/bj920289，
最多15只，只列100%确定的公司，不确定就少列或不列）。

支持的数值字段(单位): pe_ratio(市盈率), pb_ratio(市净率), market_cap(总市值,单位亿元),
price(股价,元), change_pct(涨跌幅%)
operator: <, >, <=, >=
sort_by: 排序字段(pe_ratio/pb_ratio/market_cap/price/change_pct), sort_order: asc/desc, limit: 默认20, 最大50

严格输出JSON，不要有其他内容:
{
  "sector": null,
  "industry": "银行",
  "concept": null,
  "candidate_stocks": [],
  "filters": [{"field": "pe_ratio", "operator": "<", "value": 10}],
  "sort_by": null,
  "sort_order": null,
  "limit": 20
}
无明确板块/行业时sector和industry都为null。
完全无法解析时输出: {"error": "原因"}"""


def parse_query_with_doubao(query: str) -> dict:
    """豆包解析自然语言为结构化选股条件；失败时用本地规则兜底。"""
    prompt = f"{SCREEN_SYSTEM_PROMPT}\n\n用户输入: {query}"
    try:
        response = call_doubao_api(prompt)
        result = _extract_json(response)
        if "error" in result:
            raise ValueError(result["error"])
        return result
    except Exception as exc:
        print(f"  [Screen] AI解析不可用，使用本地规则: {exc}")
        return _parse_query_locally(query)


def _parse_query_locally(query: str) -> dict:
    """有限但可解释的本地解析，覆盖常见行业/概念和数值条件。"""
    sector = None
    industry = None
    known_terms = [
        "锂电池", "新能源", "半导体", "芯片", "人工智能", "大模型", "光伏", "储能",
        "创新药", "机器人", "算力", "低空经济",
        "银行", "券商", "证券", "保险", "房地产", "医药", "消费", "白酒", "军工", "汽车",
    ]
    industry_terms = {"银行", "券商", "证券", "保险", "房地产", "医药", "消费", "白酒", "军工", "汽车"}
    for term in known_terms:
        if term in query:
            if term in industry_terms:
                industry = term
            else:
                sector = term
            break

    field_terms = {
        "pe_ratio": ("pe", "市盈率", "估值"),
        "pb_ratio": ("pb", "市净率"),
        "market_cap": ("市值",),
        "price": ("股价", "价格", "元以下"),
        "change_pct": ("涨幅", "跌幅", "涨停", "跌停"),
    }
    filters = []
    for field, terms in field_terms.items():
        if not any(term in query.lower() for term in terms):
            continue
        match = re.search(r"(低于|不超过|小于|高于|不低于|超过|大于|达到|涨超|<|>)\s*(\d+(?:\.\d+)?)", query)
        if not match:
            continue
        value = float(match.group(2))
        op_word = match.group(1)
        operator = "<" if op_word in ("低于", "不超过", "小于", "<") else ">=" if op_word in ("高于", "不低于", "超过", "大于", "达到", "涨超", ">") else "<"
        if field == "market_cap":
            value = value  # 统一按亿元；比较时再换算成元
        filters.append({"field": field, "operator": operator, "value": value})

    sort_by = None
    sort_order = None
    limit_match = re.search(r"前\s*(\d+)\s*(?:只|名)", query)
    limit = int(limit_match.group(1)) if limit_match else 20
    return {"sector": sector, "industry": industry, "filters": filters, "sort_by": sort_by, "sort_order": sort_order, "limit": min(limit, 50), "_analysis_mode": "local-rules"}


def _fetch_sina_page(page: int, num: int = PAGE_SIZE, sort: str = "changepercent", asc: str = "0") -> list[dict]:
    """拉取新浪沪深A列表的一页。新浪不支持按市值排序，按条件选排序字段。"""
    params = {
        "page": str(page), "num": str(num), "sort": sort, "asc": asc,
        "node": "hs_a", "symbol": "", "_s_r_a": "init",
    }
    resp = requests.get(SINA_LIST_URL, params=params, headers=SINA_HEADERS, timeout=15)
    resp.raise_for_status()
    text = resp.text.strip()
    if not text or text == "null":
        return []
    data = json.loads(text)
    return data if isinstance(data, list) else []


def _derive_sort(filters: list[dict], parsed: dict) -> tuple[str, str]:
    """根据筛选条件推导新浪排序字段与方向，优先满足数值条件。"""
    # 新浪 asc=0 表示降序, asc=1 表示升序
    # 显式排序优先
    if parsed.get("sort_by"):
        alias = {
            "pe_ratio": "per", "pb_ratio": "pb", "price": "trade",
            "change_pct": "changepercent", "market_cap": "mktcap",
        }
        order = parsed.get("sort_order") or "desc"
        return alias.get(parsed["sort_by"], "changepercent"), "0" if order == "desc" else "1"
    # 数值筛选: 使最严苛条件能快速命中（如 PE<20 -> per asc）
    for cond in filters:
        field = cond.get("field")
        op = cond.get("operator")
        if field == "pe_ratio":
            # PE<20 需要升序(小在前): asc=1; PE>X 需要降序: asc=0
            return "per", "1" if op in ("<", "<=") else "0"
        if field == "pb_ratio":
            return "pb", "1" if op in ("<", "<=") else "0"
        if field == "price":
            return "trade", "1" if op in ("<", "<=") else "0"
        if field == "change_pct":
            return "changepercent", "0" if op in (">", ">=") else "1"
    return "changepercent", "0"  # 默认按涨跌幅降序


def _normalize_row(row: dict) -> dict:
    """新浪行 -> 统一结构；mktcap 万元 -> 元。"""
    def to_float(value):
        try:
            return float(value)
        except (TypeError, ValueError):
            return 0.0

    code_raw = str(row.get("symbol", "") or row.get("code", ""))
    code = code_raw[-6:] if code_raw else str(row.get("code", ""))
    mktcap_wan = to_float(row.get("mktcap"))
    return {
        "code": code,
        "name": str(row.get("name", "")),
        "price": to_float(row.get("trade")),
        "change_pct": to_float(row.get("changepercent")),
        "pe_ratio": to_float(row.get("per")),
        "pb_ratio": to_float(row.get("pb")),
        "market_cap": mktcap_wan * 1e4,  # 万元 -> 元
    }


def _filter_field_value(stock: dict, field: str) -> float:
    if field == "market_cap":
        return stock.get("market_cap", 0.0)
    return float(stock.get(field, 0.0) or 0.0)


def _apply_filters(stock: dict, filters: list[dict]) -> bool:
    for cond in filters:
        field = cond.get("field")
        operator = cond.get("operator")
        try:
            value = float(cond.get("value", 0))
        except (TypeError, ValueError):
            continue
        actual = _filter_field_value(stock, field)
        if field == "market_cap":
            value = value * 1e8  # 条件中的亿元 -> 元
        # 估值语义保护：PE/PB 为负表示亏损或资不抵债，
        # “低于 X”的条件默认不应把负值算作命中。
        if field in ("pe_ratio", "pb_ratio") and operator in ("<", "<=") and actual <= 0:
            return False
        if operator == "<" and not (actual < value):
            return False
        if operator == ">" and not (actual > value):
            return False
        if operator == "<=" and not (actual <= value):
            return False
        if operator == ">=" and not (actual >= value):
            return False
    return True


def _sort_stocks(stocks: list[dict], sort_by: str, sort_order: str) -> list[dict]:
    if not sort_by:
        return stocks
    reverse = sort_order == "desc"
    stocks.sort(key=lambda s: _filter_field_value(s, sort_by), reverse=reverse)
    return stocks


def _normalize_market_code(code) -> str:
    """把 sz002428 / 002428 / SZ002428 / 600015.SH 统一为小写市场代码。"""
    text = str(code or "").strip().lower()
    if not text:
        return ""
    text = re.sub(r"\.(sh|sz|bj)$", "", text)
    text = text.replace("_", "")
    m = re.fullmatch(r"(sh|sz|bj)(\d{6})", text)
    if m:
        return f"{m.group(1)}{m.group(2)}"
    if re.fullmatch(r"\d{6}", text):
        prefix = "sh" if text[0] == "6" else "sz" if text[0] in "03" else "bj"
        return f"{prefix}{text}"
    return ""


def _fetch_tencent_quotes(codes: list[str]) -> list[dict]:
    """用腾讯批量行情接口拉取指定代码的实时数据（一次最多60只）。

    返回统一结构（同新浪行），无效/不存在的代码会被丢弃。
    字段索引（实测）: 1名称 3现价 32涨跌幅% 39市盈率 45总市值(亿) 46市净率。
    """
    def to_float(value):
        try:
            return float(value)
        except (TypeError, ValueError):
            return 0.0

    rows: dict[str, dict] = {}
    for i in range(0, len(codes), 60):
        chunk = codes[i:i + 60]
        resp = requests.get(TENCENT_QUOTE_URL + ",".join(chunk), headers=TENCENT_HEADERS, timeout=15)
        resp.raise_for_status()
        resp.encoding = "gbk"
        for var, value in re.findall(r'v_((?:sh|sz|bj)\d{6})="([^"]*)"', resp.text):
            fields = value.split("~")
            if len(fields) < 47:
                continue
            name = str(fields[1]).strip()
            if not name:
                continue  # 无效代码（返回空壳）
            market_cap_yi = to_float(fields[45])
            rows[var] = {
                "code": var[-6:],
                "name": name,
                "price": to_float(fields[3]),
                "change_pct": to_float(fields[32]),
                "pe_ratio": to_float(fields[39]),
                "pb_ratio": to_float(fields[46]),
                "market_cap": market_cap_yi * 1e8,  # 亿 -> 元
            }
    return [rows[c] for c in codes if c in rows]  # 保持输入顺序


def _concept_candidates(query: str, parsed: dict) -> tuple[list[str], str]:
    """收集概念候选代码：豆包 candidate_stocks + 内置兜底表。返回 (codes, 概念名)。"""
    codes: list[str] = []
    concept = ""
    raw = parsed.get("candidate_stocks") or []
    for code in raw:
        norm = _normalize_market_code(code)
        if norm and norm not in codes:
            codes.append(norm)
    concept = parsed.get("concept") or ""
    # 兜底表匹配原始输入（豆包失败时本地规则无法识别概念）
    for term, stock_codes in CONCEPT_FALLBACK.items():
        if term in query:
            for code in stock_codes:
                if code not in codes:
                    codes.append(code)
            concept = concept or term
    return codes, concept


def _drop_st_stocks(stocks: list[dict], query: str) -> list[dict]:
    """剔除 ST/*ST/退市整理股；查询本身带"ST"字样时保留。"""
    if re.search(r"\bst|退", query, re.IGNORECASE):
        return stocks
    return [s for s in stocks if not (s["name"].startswith("*ST") or s["name"].startswith("ST") or s["name"].startswith("退"))]


def screen_stocks(query: str) -> dict:
    """
    完整选股链路：NL 解析 -> 新浪行情池扫描 -> 过滤/排序/截断。
    概念/题材（成分股名不含关键词，如"磷化铟"）走候选代码 + 腾讯实时行情路径；
    其余走新浪全市场扫描路径。全部在服务端完成。
    """
    # 内置概念兜底命中时跳过豆包（<1s 直通），本地规则仍可解析附带的数值条件；
    # 其余概念/查询交给豆包解析。
    fallback_hit = any(term in (query or "") for term in CONCEPT_FALLBACK)
    parsed = _parse_query_locally(query) if fallback_hit else parse_query_with_doubao(query)
    if isinstance(parsed, dict) and parsed.get("error"):
        raise ValueError(parsed["error"])

    keyword = parsed.get("sector") or parsed.get("industry") or ""
    filters = parsed.get("filters") or []
    sort_by = parsed.get("sort_by")
    sort_order = parsed.get("sort_order") or "desc"
    try:
        limit = min(int(parsed.get("limit") or 20), 50)
    except (TypeError, ValueError):
        limit = 20

    # ---- 概念候选路径：成分股代码 + 腾讯实时行情 ----
    candidate_codes, concept = _concept_candidates(query, parsed)
    if candidate_codes:
        try:
            pool = _fetch_tencent_quotes(candidate_codes)
        except requests.RequestException as exc:
            raise ValueError(f"行情数据源(腾讯)请求失败: {exc}")
        kept = [s for s in pool if _apply_filters(s, filters)]
        sorted_stocks = _sort_stocks(kept, sort_by, sort_order)
        stocks = _drop_st_stocks(sorted_stocks, query)[:limit]
        valid = len(pool)
        dropped = valid - len(kept)
        note = f"概念「{concept or query}」给出 {len(candidate_codes)} 只候选标的，行情校验 {valid} 只有效"
        if dropped:
            note += f"，{dropped} 只被估值/价格条件过滤"
        st_removed = len(sorted_stocks) - len(stocks)
        if st_removed:
            note += f"，已剔除 {st_removed} 只 ST/*ST"
        if not stocks:
            note += "；请检查条件是否过严，或该概念标的过少"
        return {
            "parsed": parsed,
            "board_code": None,
            "board_type": None,
            "stocks": stocks,
            "total_count": len(stocks),
            "source": "Doubao NL + 概念成分 + 腾讯行情",
            "note": note,
        }

    # 解析不出任何板块/条件时直接说明原因，避免把"默认涨幅榜"误当查询结果返回。
    if not keyword and not filters:
        if query.strip():
            hint = "（豆包解析当前不可用）" if parsed.get("_analysis_mode") == "local-rules" else "（豆包解析未给出板块/概念成分）"
            raise ValueError(
                f"未能识别「{query}」对应的板块/概念/条件{hint}。"
                "建议输入具体公司名（如 云南锗业）、行业名（如 银行），或估值/涨跌条件（如 市盈率低于20）。"
            )
        # 空输入：保持旧行为，回落为默认行情榜
        pass

    candidates: list[dict] = []
    sort_field, asc = _derive_sort(filters, parsed)
    target = min(max(limit * 2, limit + 20), 80)  # 集齐 target 即可停
    scanned = 0
    try:
        # 覆盖上限：2000 只。新浪 per 升序时负 PE(亏损)在前，
        # 正 PE 区段在 1000+ 名之后，因此数值场景同样需要扫满。
        page_cap = 20
        # 分批并行拉页；每批 PAGE_WORKERS 页，直到命中目标或页数上限
        start_page = 1
        while start_page <= page_cap:
            end_page = min(start_page + PAGE_WORKERS - 1, page_cap)
            pages = list(range(start_page, end_page + 1))
            with ThreadPoolExecutor(max_workers=PAGE_WORKERS, thread_name_prefix="sina") as pool:
                futures = {pool.submit(_fetch_sina_page, p, PAGE_SIZE, sort_field, asc): p for p in pages}
                for future in futures:
                    try:
                        rows = future.result()
                    except requests.RequestException as exc:
                        raise ValueError(f"行情数据源请求失败: {exc}")
                    scanned += len(rows)
                    for row in rows:
                        stock = _normalize_row(row)
                        if not stock["code"] or not stock["name"]:
                            continue
                        if keyword and keyword not in stock["name"]:
                            continue
                        if _apply_filters(stock, filters):
                            candidates.append(stock)
            if len(candidates) >= target:
                break
            if scanned == 0 and len(pages) == PAGE_WORKERS:
                break  # 首批发回空，接口异常，避免死循环
            start_page = end_page + 1
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"行情数据源请求失败: {exc}")

    sorted_stocks = _sort_stocks(candidates, sort_by, sort_order)
    stocks = _drop_st_stocks(sorted_stocks, query)[:limit]
    st_removed = len(sorted_stocks) - len(stocks)
    note = ""
    if keyword and not stocks:
        note = f"名称中未匹配到「{keyword}」（概念板块不按名称归属）。请直接输入公司名，或改用估值/价格/涨跌幅条件。"
    elif keyword:
        note = f"按名称匹配「{keyword}」，扫描约 {scanned} 只后取前 {len(stocks)} 只"
    elif filters:
        note = f"按条件排序扫描约 {scanned} 只，应用 {len(filters)} 个条件后取前 {len(stocks)} 只"
    elif not stocks:
        note = "没有找到满足条件的股票，请尝试放宽条件"
    if st_removed and stocks:
        note += f"（已剔除 {st_removed} 只 ST/*ST）"

    return {
        "parsed": parsed,
        "board_code": None,
        "board_type": None,
        "stocks": stocks,
        "total_count": len(stocks),
        "source": "Doubao NL + 新浪行情",
        "note": note,
    }
