import { NextResponse } from "next/server";

// 个股日 K 线（自选股点开看走势用）。
//
// 数据源：新浪 getKLineData，实测单只 120 根约 13KB、响应很快，
// 且与本项目已有的行情链路（腾讯报价 + 新浪全市场清单）同属国内可达源。
// 东方财富的 stock_zh_a_hist 在这台机器上会 RemoteDisconnected，不作主源。
//
// 只做「日 K + 均线」，不做分时：分时数据量更大、刷新频率更高，
// 而这个模块的用途是「点开看一眼这只票最近怎么走的」，日 K 就够。

const KLINE_URL =
  "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Referer: "https://finance.sina.com.cn/",
};

/** 沪 sh / 深 sz / 北 bj —— 与 lib/stock-quote.ts 的 marketPrefix 保持一致 */
function prefixOf(code: string): "sh" | "sz" | "bj" {
  if (/^(60|68|90|11|13|50|51|58)/.test(code)) return "sh";
  if (/^(43|83|87|92|40|42)/.test(code)) return "bj";
  return "sz";
}

export interface KlineBar {
  /** YYYY-MM-DD */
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

/** 简单移动平均；不足窗口的位置输出 null，前端跳过不画。 */
function ma(closes: number[], window: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= window) sum -= closes[i - window];
    out.push(i >= window - 1 ? sum / window : null);
  }
  return out;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = (url.searchParams.get("code") || "").trim();
  const code = raw.slice(-6);

  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json(
      { code, bars: [], ma5: [], ma10: [], ma20: [], error: "股票代码必须是 6 位数字" },
      { status: 400 }
    );
  }

  const daysRaw = Number(url.searchParams.get("days") || 120);
  // 夹在 20..250：少于 20 根画不出均线，多于 250 屏幕上也糊成一片
  const days = Math.min(250, Math.max(20, Number.isFinite(daysRaw) ? daysRaw : 120));

  try {
    const symbol = `${prefixOf(code)}${code}`;
    const params = new URLSearchParams({
      symbol,
      scale: "240", // 240 分钟 = 日线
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
      .map((r) => ({
        day: String(r.day ?? "").slice(0, 10),
        open: num(r.open),
        high: num(r.high),
        low: num(r.low),
        close: num(r.close),
        volume: num(r.volume),
      }))
      .filter((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.day) && b.close > 0);

    if (bars.length === 0) throw new Error("没有取到该股的日 K 数据");

    const closes = bars.map((b) => b.close);
    return NextResponse.json({
      code,
      symbol,
      bars,
      ma5: ma(closes, 5),
      ma10: ma(closes, 10),
      ma20: ma(closes, 20),
      error: null,
    });
  } catch (e) {
    // 与项目其它行情代理一致：上游抖动返回 200 + 空数据 + 说明，
    // 让界面显示「暂时取不到走势」而不是把整个面板打成错误页。
    return NextResponse.json({
      code,
      symbol: `${prefixOf(code)}${code}`,
      bars: [],
      ma5: [],
      ma10: [],
      ma20: [],
      error: e instanceof Error ? e.message : "日 K 取不到",
    });
  }
}
