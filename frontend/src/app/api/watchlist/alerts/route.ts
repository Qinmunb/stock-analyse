import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session-user";
import { listWatch, validCode } from "@/lib/watch-store";
import {
  DEFAULT_RULE,
  deleteAlertRule,
  getAlertMap,
  upsertAlertRule,
  type PartialAlertRule,
} from "@/lib/watch-alerts";
import { fetchStockQuotes } from "@/lib/stock-quote";
import { fetchKline } from "@/lib/kline";
import { evaluateSignals } from "@/lib/alert-evaluate";

export const dynamic = "force-dynamic";

const KLINE_CONCURRENCY = 4;
/** 单次请求最多为多少只自选计算日 K。超出部分明确提示，不静默拉全量。 */
const KLINE_BUDGET = 60;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      out[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function GET(request: NextRequest) {
  const userId = currentUserId(request);
  const entries = listWatch(userId);
  if (!entries.length) {
    return NextResponse.json({
      as_of: new Date().toISOString(),
      rules: [],
      items: [],
      triggers: [],
      default_rule: DEFAULT_RULE,
      kline_budget: KLINE_BUDGET,
      kline_skipped: 0,
      error: null,
    });
  }

  const codes = entries.map((entry) => entry.code);
  const rules = getAlertMap(userId, codes);
  const klineCodes = codes.slice(0, KLINE_BUDGET);
  const [quotes, klines] = await Promise.all([
    fetchStockQuotes(codes),
    mapLimit(klineCodes, KLINE_CONCURRENCY, (code) => fetchKline(code, 30)),
  ]);
  const quoteMap = new Map(quotes.map((quote) => [quote.code, quote]));
  const klineMap = new Map(klines.map((kline) => [kline.code, kline]));

  const items = entries.map((entry) => {
    const rule = rules.get(entry.code) ?? {
      user_id: userId,
      code: entry.code,
      ...DEFAULT_RULE,
      updated_at: 0,
    };
    const quote = quoteMap.get(entry.code);
    const kline = klineMap.get(entry.code);
    const withinBudget = klineCodes.includes(entry.code);
    const triggers = quote
      ? evaluateSignals({
          quote,
          bars: kline?.bars ?? [],
          rule,
        })
      : [];
    return {
      code: entry.code,
      name: quote?.name || entry.name || entry.code,
      quote_name: quote?.name || "",
      price: quote?.price ?? null,
      change_pct: quote?.change_pct ?? null,
      quoted: Boolean(quote?.ok),
      kline_available: Boolean(kline?.bars.length),
      kline_error: withinBudget ? kline?.error ?? null : `本次只计算前 ${KLINE_BUDGET} 只自选的日 K`,
      rule,
      triggers,
    };
  });

  return NextResponse.json({
    as_of: new Date().toISOString(),
    rules: items.map((item) => item.rule),
    items,
    triggers: items.filter((item) => item.triggers.length > 0),
    default_rule: DEFAULT_RULE,
    kline_budget: KLINE_BUDGET,
    kline_skipped: Math.max(0, codes.length - klineCodes.length),
    error: null,
  });
}

export async function PATCH(request: NextRequest) {
  const userId = currentUserId(request);
  let body: { code?: string; rule?: PartialAlertRule; reset?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const code = String(body.code || "").trim();
  if (!validCode(code)) {
    return NextResponse.json({ error: "股票代码不合法" }, { status: 400 });
  }
  if (!listWatch(userId).some((entry) => entry.code === code)) {
    return NextResponse.json({ error: "该股票不在自选里" }, { status: 404 });
  }

  if (body.reset) {
    deleteAlertRule(userId, code);
    return NextResponse.json({ ok: true, rule: null, reset: true });
  }

  const rule = upsertAlertRule(userId, code, body.rule ?? {});
  return NextResponse.json({ ok: true, rule });
}
