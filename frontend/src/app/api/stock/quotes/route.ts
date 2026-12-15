import { NextResponse, type NextRequest } from "next/server";
import { fetchStockQuotes } from "@/lib/stock-quote";

// 批量个股现价：给盘后筛选页的入选名单「叠加实时行情」用。
//
// 扫描产物按交易日缓存，入选表里的现价/涨跌幅停留在扫描那一刻；
// 行情源（腾讯）按代码批量现取一次很便宜（40 只/批），筛选页挂载后
// 用这份路由补一次最新价，交易时段内再周期刷新，消除「筛选页比行情页旧」的观感。

export const dynamic = "force-dynamic";

/** 单次最多同步多少只。四套口径的并集一般几十只，留足余量即可。 */
const MAX_CODES = 300;

export async function GET(request: NextRequest) {
  const raw = String(request.nextUrl.searchParams.get("codes") || "");
  const codes = [...new Set(raw.split(",").map((c) => c.trim()).filter(Boolean))];
  if (!codes.length) {
    return NextResponse.json({ quotes: [], as_of: new Date().toISOString(), error: null });
  }
  if (codes.length > MAX_CODES) {
    return NextResponse.json({ quotes: [], as_of: null, error: `一次最多同步 ${MAX_CODES} 只` }, { status: 400 });
  }

  try {
    const quotes = await fetchStockQuotes(codes);
    return NextResponse.json({ quotes, as_of: new Date().toISOString(), error: null });
  } catch (err) {
    return NextResponse.json({
      quotes: [],
      as_of: new Date().toISOString(),
      error: (err as Error).message || "行情获取失败",
    });
  }
}
