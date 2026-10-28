import { NextResponse } from "next/server";

// 涨跌榜代理：浏览器直连东方财富在该网络不可达，
// 改由 Next 服务端访问新浪排行接口（无 CORS 限制）。
const SINA_RANK_URL =
  "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData";

function buildUrl(asc: string): string {
  const params = new URLSearchParams({
    page: "1",
    num: "10",
    sort: "changepercent",
    asc,
    node: "hs_a",
    symbol: "",
    _s_r_a: "init",
  });
  return `${SINA_RANK_URL}?${params.toString()}`;
}

interface RankRow {
  code?: string | number;
  name?: string;
  trade?: string | number;
  changepercent?: string | number;
}

function toMover(item: RankRow) {
  // 新浪偶尔返回 '-' / 空字符串。缺失应显示为「—」，
  // 不能被 Number(...) || 0 伪装成真实的平盘/零价。
  const price = item.trade === undefined || item.trade === null || String(item.trade).trim() === "" || String(item.trade).trim() === "-" ? null : Number(item.trade);
  const pct = item.changepercent === undefined || item.changepercent === null || String(item.changepercent).trim() === "" || String(item.changepercent).trim() === "-" ? null : Number(item.changepercent);
  return {
    code: String(item.code ?? "").slice(-6),
    name: String(item.name ?? ""),
    price: price !== null && Number.isFinite(price) ? price : null,
    changePct: pct !== null && Number.isFinite(pct) ? pct : null,
    source: "sina",
  };
}

export async function GET() {
  try {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Referer: "https://finance.sina.com.cn/",
    };
    const [gResp, lResp] = await Promise.all([
      fetch(buildUrl("0"), { headers, signal: AbortSignal.timeout(15000), cache: "no-store" }),
      fetch(buildUrl("1"), { headers, signal: AbortSignal.timeout(15000), cache: "no-store" }),
    ]);
    const [gainers, losers] = await Promise.all([gResp.json(), lResp.json()]);
    return NextResponse.json({
      gainers: (Array.isArray(gainers) ? gainers : []).map(toMover),
      losers: (Array.isArray(losers) ? losers : []).map(toMover),
      source: "sina",
    });
  } catch (e) {
    return NextResponse.json(
      { gainers: [], losers: [], source: "sina", error: e instanceof Error ? e.message : "rank failed" },
      { status: 200 }
    );
  }
}
