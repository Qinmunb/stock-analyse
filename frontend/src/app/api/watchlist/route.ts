import { NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/** 盘后全市场扫描结果。无产物时返回空分组，前端据此显示"尚未生成"。 */
function emptyResult(error: string) {
  return {
    trade_date: "",
    generated_at: "",
    from_cache: false,
    scan: null,
    limit_up_recent: { label: "五日内涨停", hint: "近 5 个交易日出现过涨停", count: 0, items: [] },
    sharp_drop: { label: "三日内跌超 10%", hint: "近 3 个交易日累计跌幅超过 10%", count: 0, items: [] },
    board_streak: { label: "连续两天收涨板块", hint: "板块指数连续两个交易日收涨", count: 0, items: [] },
    sources: [],
    error,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const refresh = searchParams.get("refresh") || "false";
  try {
    const res = await fetch(
      `${BACKEND}/api/watchlist?refresh=${encodeURIComponent(refresh)}`,
      { cache: "no-store", signal: AbortSignal.timeout(180000) }
    );
    if (!res.ok) {
      return NextResponse.json(emptyResult(`后端返回 ${res.status}`));
    }
    return NextResponse.json(await res.json());
  } catch (e) {
    const msg = e instanceof Error && e.name === "TimeoutError" ? "扫描超时" : "无法连接后端服务";
    return NextResponse.json(emptyResult(msg));
  }
}
