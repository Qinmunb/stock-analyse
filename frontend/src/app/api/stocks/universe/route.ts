import { NextResponse } from "next/server";

// 全市场股票清单（浏览式选股的数据源）。
//
// 为什么要服务端做这件事：
// 1. 浏览器直连新浪/东财都会被跨域挡掉，而且手机端在弱网下拉 56 页不现实；
// 2. 5575 只票一次拉全在服务端只要 1.6s（8 并发），存进程内存后后续请求是 0 成本；
// 3. 搜索、排序、分页都放在服务端做，手机上只传当前要显示的那 60 条。
//
// 与 /api/stock/search 的分工：
// 那个走东财 suggest，强在"知道名字，想快速定位一只"（支持拼音首字母）；
// 这个走新浪全量清单，强在"不知道买啥，想按涨幅/成交额翻一遍全市场"。

const SINA_NODE_URL =
  "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
  Referer: "https://vip.stock.finance.sina.com.cn/mkt/",
};

const PAGE_SIZE = 100; // 新浪单页上限
const MAX_PAGES = 60; // 5575 只 / 100 ≈ 56，留点余量
const CONCURRENCY = 8;
const CACHE_TTL_MS = 60_000; // 盘中 1 分钟内复用，收盘后本来就是静态的

export interface UniverseRow {
  code: string;
  name: string;
  price: number;
  change: number;
  change_pct: number;
  /** 成交额（元） */
  amount: number;
  /** 换手率 % */
  turnover_rate: number;
  /** 总市值（元） */
  market_cap: number;
  /** 是否停牌/无成交 */
  halted: boolean;
}

interface RawRow {
  symbol?: string;
  code?: string | number;
  name?: string;
  trade?: string | number;
  pricechange?: string | number;
  changepercent?: string | number;
  amount?: string | number;
  turnoverratio?: string | number;
  mktcap?: string | number;
  volume?: string | number;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toRow(r: RawRow): UniverseRow | null {
  const code = String(r.code ?? "").slice(-6);
  const name = String(r.name ?? "").trim();
  // 只认 6 位数字代码：新浪偶尔混入非 A 股条目（指数、债券）
  if (!/^\d{6}$/.test(code) || !name) return null;

  const price = num(r.trade);
  const volume = num(r.volume);
  return {
    code,
    name,
    price,
    change: num(r.pricechange),
    change_pct: num(r.changepercent),
    amount: num(r.amount),
    turnover_rate: num(r.turnoverratio),
    // 新浪的 mktcap 单位是万元
    market_cap: num(r.mktcap) * 10000,
    halted: price <= 0 || volume <= 0,
  };
}

async function fetchPage(page: number): Promise<UniverseRow[]> {
  const params = new URLSearchParams({
    page: String(page),
    num: String(PAGE_SIZE),
    sort: "symbol",
    asc: "1",
    node: "hs_a",
    symbol: "",
    _s_r_a: "page",
  });
  const res = await fetch(`${SINA_NODE_URL}?${params.toString()}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(25_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as RawRow[] | null;
  if (!Array.isArray(body)) return [];
  return body.map(toRow).filter((x): x is UniverseRow => x !== null);
}

let cache: { rows: UniverseRow[]; at: number } | null = null;
let inflight: Promise<UniverseRow[]> | null = null;

/** 拉全市场，带进程内缓存与并发去重（同一时刻多个请求只真正拉一次）。 */
async function loadUniverse(): Promise<UniverseRow[]> {
  const fresh = cache && Date.now() - cache.at < CACHE_TTL_MS;
  if (fresh) return cache!.rows;
  if (inflight) return inflight;

  inflight = (async () => {
    const queue = Array.from({ length: MAX_PAGES }, (_, i) => i + 1);
    const out: UniverseRow[] = [];

    async function worker() {
      for (;;) {
        const page = queue.shift();
        if (page === undefined) return;
        try {
          const rows = await fetchPage(page);
          out.push(...rows);
          // 空页说明已经到底了，把剩下的队列清空
          if (rows.length === 0) queue.length = 0;
        } catch {
          // 单页失败不拖垮整体：少了 100 只也能用来浏览，前端会带上 total 说明
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    // 按代码去重（分页边界偶尔重复）
    const seen = new Set<string>();
    const rows = out.filter((r) => (seen.has(r.code) ? false : (seen.add(r.code), true)));
    if (rows.length > 0) cache = { rows, at: Date.now() };
    return rows;
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}

type SortKey = "change" | "change_asc" | "amount" | "turnover" | "code";

const SORTERS: Record<SortKey, (a: UniverseRow, b: UniverseRow) => number> = {
  change: (a, b) => b.change_pct - a.change_pct,
  change_asc: (a, b) => a.change_pct - b.change_pct,
  amount: (a, b) => b.amount - a.amount,
  turnover: (a, b) => b.turnover_rate - a.turnover_rate,
  code: (a, b) => a.code.localeCompare(b.code),
};

function isSortKey(v: string): v is SortKey {
  return v in SORTERS;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  // 指定代码列表：拼音搜索先经东财 suggest 拿到代码，再回这里取行情，
  // 这样拼音命中的结果和主列表字段完全一致（有价、有涨幅），不用两套渲染。
  const codesRaw = (url.searchParams.get("codes") || "").trim();
  const codes = codesRaw
    ? codesRaw
        .split(",")
        .map((s) => s.trim().slice(-6))
        .filter((s) => /^\d{6}$/.test(s))
    : null;
  const sortRaw = url.searchParams.get("sort") || "change";
  const sort: SortKey = isSortKey(sortRaw) ? sortRaw : "change";
  const limitRaw = Number(url.searchParams.get("limit") || 60);
  const limit = Math.min(120, Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 60));
  const offsetRaw = Number(url.searchParams.get("offset") || 0);
  const offset = Math.max(0, Number.isFinite(offsetRaw) ? offsetRaw : 0);
  // 默认不显示停牌股：浏览全市场时它们只是噪音
  const includeHalted = url.searchParams.get("halted") === "1";

  try {
    let rows = await loadUniverse();

    if (codes && codes.length > 0) {
      // 按传入顺序返回（suggest 的相关性排序比代码序更有意义），且不受停牌过滤影响
      const byCode = new Map(rows.map((r) => [r.code, r]));
      rows = codes.map((c) => byCode.get(c)).filter((r): r is UniverseRow => Boolean(r));
    } else {
      if (!includeHalted) rows = rows.filter((r) => !r.halted);

      if (q) {
        const upper = q.toUpperCase();
        rows = rows.filter(
          (r) => r.code.includes(q) || r.name.includes(q) || r.name.toUpperCase().includes(upper)
        );
      }

      rows = rows.slice().sort(SORTERS[sort]);
    }

    const total = rows.length;
    const items = rows.slice(offset, offset + limit);

    return NextResponse.json({
      items,
      total,
      offset,
      limit,
      has_more: offset + items.length < total,
      as_of: new Date(cache?.at ?? Date.now()).toISOString(),
      error: null,
    });
  } catch (e) {
    // 上游抖动一律 200 + 说明，前端据此显示"暂时取不到"而不是整块崩掉
    return NextResponse.json({
      items: [],
      total: 0,
      offset,
      limit,
      has_more: false,
      as_of: new Date().toISOString(),
      error: e instanceof Error ? e.message : "全市场清单暂时取不到",
    });
  }
}
