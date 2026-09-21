import { NextRequest, NextResponse } from "next/server";

// 板块成分股代理：浏览器 → /api/market/sectors/{code}/stocks → Python 后端
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const limit = request.nextUrl.searchParams.get("limit") ?? "20";

  try {
    const res = await fetch(
      `${BACKEND}/api/market/sectors/${encodeURIComponent(code)}/stocks?limit=${encodeURIComponent(limit)}`,
      { cache: "no-store", signal: AbortSignal.timeout(20000) }
    );
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (e) {
    return NextResponse.json(
      {
        board_code: code,
        board_name: "",
        as_of: "",
        stocks: [],
        error: e instanceof Error ? e.message : "成分股获取失败",
      },
      { status: 200 }
    );
  }
}
