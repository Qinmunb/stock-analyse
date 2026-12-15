// 日 K 数据源与均线计算。API 与复盘页共用，避免两套解析口径。

const KLINE_URL =
  "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Referer: "https://finance.sina.com.cn/",
};

export interface KlineBar {
  day: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface RawBar {
  day?: string;
  open?: string | number;
  high?: string | number;
  low?: string | number;
  close?: string | number;
  volume?: string | number;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function prefixOf(code: string): "sh" | "sz" | "bj" {
  if (/^(60|68|90|11|13|50|51|58)/.test(code)) return "sh";
  if (/^(43|83|87|92|40|42)/.test(code)) return "bj";
  return "sz";
}

export function movingAverage(closes: number[], window: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= window) sum -= closes[i - window];
    out.push(i >= window - 1 ? sum / window : null);
  }
  return out;
}

/**
 * K 线周期。新浪同一接口用 scale 区分：
 *   240 = 日线，1200 = 周线，7200 = 月线。
 * 周/月由服务端按交易所口径切分，比在客户端按自然周聚合准
 * （节假日与跨月那一周的处理差异很大）。
 */
export type KlineScale = 240 | 1200 | 7200;

export const SCALE_LABEL: Record<KlineScale, string> = {
  240: "日",
  1200: "周",
  7200: "月",
};

export async function fetchKline(code: string, days = 120, scale: KlineScale = 240): Promise<{
  code: string;
  symbol: string;
  scale: KlineScale;
  bars: KlineBar[];
  ma5: (number | null)[];
  ma10: (number | null)[];
  ma20: (number | null)[];
  error: string | null;
}> {
  const symbol = `${prefixOf(code)}${code}`;
  try {
    const params = new URLSearchParams({
      symbol,
      scale: String(scale),
      ma: "no",
      datalen: String(days),
    });
    const res = await fetch(`${KLINE_URL}?${params.toString()}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as RawBar[] | null;
    if (!Array.isArray(body)) throw new Error("行情源返回格式异常");

    const bars: KlineBar[] = body
      .map((row) => ({
        day: String(row.day ?? "").slice(0, 10),
        open: num(row.open),
        high: num(row.high),
        low: num(row.low),
        close: num(row.close),
        volume: num(row.volume),
      }))
      .filter((bar) => /^\d{4}-\d{2}-\d{2}$/.test(bar.day) && bar.close > 0);

    if (bars.length === 0) throw new Error("没有取到该股的 K 线数据");
    const closes = bars.map((bar) => bar.close);
    return {
      code,
      symbol,
      scale,
      bars,
      ma5: movingAverage(closes, 5),
      ma10: movingAverage(closes, 10),
      ma20: movingAverage(closes, 20),
      error: null,
    };
  } catch (error) {
    return {
      code,
      symbol,
      scale,
      bars: [],
      ma5: [],
      ma10: [],
      ma20: [],
      error: error instanceof Error ? error.message : "K 线取不到",
    };
  }
}
