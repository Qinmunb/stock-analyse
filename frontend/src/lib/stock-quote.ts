// 个股行情：腾讯 qt.gtimg.cn（GB18030 文本 + ~ 分隔）。
//
// 为什么不用东方财富 ulist.np：本机实测 `push2.eastmoney.com/api/qt/ulist.np/get`
// 在 Node 与 Python 两侧都返回 "fetch failed" / "Remote end closed connection"，
// 而腾讯这条路径稳定（同一台机器、同一时刻）。板块与宽度仍走东财 clist，
// 那条路径是通的 —— 只有单只个股批量这块改用腾讯。
//
// 返回示例（v_sh600519="1~贵州茅台~600519~1324.97~..."）字段下标见 FIELD 常量。
// 一次请求可以带几十只，前缀：沪 sh / 深 sz / 北 bj。

const QUOTE_URL = "https://qt.gtimg.cn/q=";
const TIMEOUT_MS = 8000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

/** 一个请求里最多塞多少只。腾讯对超长 URL 会截断，40 是个稳妥值。 */
const BATCH = 40;

/** 字段下标（实测确认，见 backend/services/market_service.py 的腾讯解析一致）。 */
const F = {
  name: 1,
  code: 2,
  price: 3,
  prevClose: 4,
  open: 5,
  /** 买一价/量的起始下标：9,10 买一 … 17,18 买五 */
  bid1: 9,
  /** 卖一价/量的起始下标：19,20 卖一 … 27,28 卖五 */
  ask1: 19,
  time: 30,
  change: 31,
  changePct: 32,
  high: 33,
  low: 34,
  turnoverRate: 38,
  pe: 39,
  amplitude: 43,
  floatCap: 44,
  totalCap: 45,
  pb: 46,
  limitUp: 47,
  limitDown: 48,
  volRatio: 49,
  avgPrice: 51,
} as const;

export interface QuoteLevel {
  price: number | null;
  /** 挂单手数 */
  vol: number | null;
}

export interface StockQuote {
  code: string;
  name: string;
  price: number | null;
  prev_close: number | null;
  open: number | null;
  change: number | null;
  change_pct: number | null;
  high: number | null;
  low: number | null;
  turnover_rate: number | null;
  amount: number | null; // 成交额（元）
  market_cap: number | null; // 总市值（元）
  amplitude: number | null; // 振幅 %
  limit_up: number | null;
  limit_down: number | null;
  vol_ratio: number | null; // 量比
  avg_price: number | null; // 均价
  /** 买一 → 买五（腾讯是「价,量」成对） */
  bids: QuoteLevel[];
  /** 卖一 → 卖五 */
  asks: QuoteLevel[];
  time: string | null; // YYYYMMDDHHMMSS
  ok: boolean;
}

/** 6 位代码 → 腾讯前缀。9 开头的 B 股与 4/8/9 开头的北交所也一并覆盖。 */
export function marketPrefix(code: string): "sh" | "sz" | "bj" {
  if (/^(60|68|90|11|13|50|51|58)/.test(code)) return "sh";
  if (/^(43|83|87|92|40|42)/.test(code)) return "bj";
  return "sz";
}

function num(v: string | undefined): number | null {
  if (v === undefined || v === "" || v === "-") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseLine(line: string): StockQuote | null {
  // v_sh600519="...";
  const m = line.match(/v_([a-z]{2})(\d{6})="([^"]*)"/);
  if (!m) return null;
  const fields = m[3].split("~");
  const code = m[2];
  const price = num(fields[F.price]);
  const ok = price !== null && price > 0;
  if (!fields[F.name]) return null;

  /** 五档成对取值：买一价/量在 9/10，卖一在 19/20，每档步进 2。 */
  const levels = (start: number): QuoteLevel[] =>
    [0, 1, 2, 3, 4].map((i) => ({
      price: num(fields[start + i * 2]),
      vol: num(fields[start + i * 2 + 1]),
    }));

  return {
    code,
    name: fields[F.name],
    price,
    prev_close: num(fields[F.prevClose]),
    open: num(fields[F.open]),
    change: num(fields[F.change]),
    change_pct: num(fields[F.changePct]),
    high: num(fields[F.high]),
    low: num(fields[F.low]),
    turnover_rate: num(fields[F.turnoverRate]),
    // [37] 是成交额（万元），换成元与其余接口口径统一
    amount: (() => {
      const wan = num(fields[37]);
      return wan === null ? null : wan * 10000;
    })(),
    // [45] 总市值（亿），换成元
    market_cap: (() => {
      const yi = num(fields[F.totalCap]);
      return yi === null ? null : yi * 100000000;
    })(),
    amplitude: num(fields[F.amplitude]),
    limit_up: num(fields[F.limitUp]),
    limit_down: num(fields[F.limitDown]),
    vol_ratio: num(fields[F.volRatio]),
    avg_price: num(fields[F.avgPrice]),
    bids: levels(F.bid1),
    asks: levels(F.ask1),
    time: fields[F.time] || null,
    ok,
  };
}

async function fetchBatch(codes: string[]): Promise<StockQuote[]> {
  const q = codes.map((c) => `${marketPrefix(c)}${c}`).join(",");
  const res = await fetch(QUOTE_URL + q, {
    headers: { Referer: "https://finance.qq.com/", "User-Agent": UA },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // 腾讯只给 GBK/GB18030，不显式解码会得到乱码名字
  const buf = Buffer.from(await res.arrayBuffer());
  const text = new TextDecoder("gb18030").decode(buf);
  const out: StockQuote[] = [];
  for (const line of text.split("\n")) {
    const q1 = parseLine(line);
    if (q1) out.push(q1);
  }
  return out;
}

/**
 * 批量取个股行情。单批失败不影响其他批：对应代码返回 ok:false 的占位，
 * 页面展示为「—」而不是整块崩掉。传空数组不发请求。
 */
export async function fetchStockQuotes(codes: string[]): Promise<StockQuote[]> {
  const uniq = [...new Set(codes.filter((c) => /^\d{6}$/.test(c)))];
  if (!uniq.length) return [];

  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += BATCH) chunks.push(uniq.slice(i, i + BATCH));

  const settled = await Promise.allSettled(chunks.map(fetchBatch));
  const map = new Map<string, StockQuote>();
  let lastError = "";
  for (const r of settled) {
    if (r.status === "fulfilled") {
      for (const q of r.value) map.set(q.code, q);
    } else {
      lastError = String((r.reason as Error)?.message || r.reason);
    }
  }

  return uniq.map((code) => {
    const hit = map.get(code);
    if (hit) return hit;
    return {
      code,
      name: "",
      price: null,
      prev_close: null,
      open: null,
      change: null,
      change_pct: null,
      high: null,
      low: null,
      turnover_rate: null,
      amount: null,
      market_cap: null,
      amplitude: null,
      limit_up: null,
      limit_down: null,
      vol_ratio: null,
      avg_price: null,
      bids: [],
      asks: [],
      time: null,
      ok: false,
      ...(lastError ? {} : {}),
    };
  });
}
