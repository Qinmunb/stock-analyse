import { NextRequest, NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/** 只探测缓存状态，不触发扫描 —— 用于首屏判断要不要显示扫描按钮。 */
export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get("mode") || "auto";
  if (!["auto", "intraday", "close"].includes(mode)) return NextResponse.json({ detail: "不支持的筛选模式" }, { status: 400 });
  try {
    // 30s：全市场扫描进行中时，后端 cache_state 可能被扫盘堵到 7s+（实测 7339ms），
    // 8s 的旧超时会把它误判成 502「筛选状态检查失败」。
    const res = await fetch(`${BACKEND}/api/watchlist/status?mode=${mode}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      return NextResponse.json({ detail: "筛选状态服务暂不可用，请重试" }, { status: 502 });
    }
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ detail: "筛选状态检查失败，请稍后重试" }, { status: 502 });
  }
}
