import { NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/** 盘后全市场扫描结果。无产物时返回空分组，前端据此显示"尚未生成"。 */
function emptyResult(error: string) {
  return {
    trade_date: "",
    generated_at: "",
    from_cache: false,
    scan: null,
    picks: {
      label: "同时满足四条件",
      hint: "五日内涨停 · 三日内回调不超过 10% · 所属板块不破 10 日线",
      count: 0,
      items: [],
    },
    picks_week: {
      label: "六条件 · 周涨幅温和口径",
      hint: "五日内涨停 · 周涨幅 ≤+30% · 周跌幅 ≤15% · 板块在 10 日线上 · 现价 <15 元 · 成交额 >5 亿",
      count: 0,
      items: [],
    },
    board_ref: {
      label: "板块参考",
      hint: "近期不破 10 日线的行业板块，按离 10 日线的距离排序",
      count: 0,
      items: [],
    },
    funnel: null,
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
