import { NextRequest, NextResponse } from "next/server";

// 板块排行代理：浏览器 → /api/market/sectors → Python 后端
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const boardType = sp.get("board_type") ?? "industry";
  const sort = sp.get("sort") ?? "change";
  const limit = sp.get("limit") ?? "30";
  const offset = sp.get("offset") ?? "0";

  const query = new URLSearchParams({ board_type: boardType, sort, limit, offset });

  try {
    const res = await fetch(`${BACKEND}/api/market/sectors?${query.toString()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (e) {
    return NextResponse.json(
      {
        board_type: boardType,
        sort,
        as_of: "",
        total: 0,
        boards: [],
        degraded: false,
        source: "",
        error: e instanceof Error ? e.message : "板块数据获取失败",
      },
      { status: 200 }
    );
  }
}
