import { NextRequest, NextResponse } from "next/server";

// 盘中市场总览代理：浏览器 → /api/market/overview → Python 后端
// 全市场宽度快照较重（约 1~3 秒），给足超时余量。
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

export async function GET(request: NextRequest) {
  const includeBreadth = request.nextUrl.searchParams.get("include_breadth") ?? "true";
  try {
    const res = await fetch(
      `${BACKEND}/api/market/overview?include_breadth=${encodeURIComponent(includeBreadth)}`,
      { cache: "no-store", signal: AbortSignal.timeout(30000) }
    );
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (e) {
    // 上游不可用时返回 200 + 空结构，让界面按「数据源不可用」渲染，
    // 而不是把它当成请求本身失败。
    return NextResponse.json(
      {
        as_of: "",
        indices: [],
        breadth: null,
        emotion: null,
        top_industry_boards: [],
        top_concept_boards: [],
        bottom_industry_boards: [],
        top_inflow_boards: [],
        top_outflow_boards: [],
        gainers: [],
        losers: [],
        sources: [],
        error: e instanceof Error ? e.message : "市场数据获取失败",
      },
      { status: 200 }
    );
  }
}
