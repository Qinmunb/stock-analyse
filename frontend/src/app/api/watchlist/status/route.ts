import { NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/** 只探测缓存状态，不触发扫描 —— 用于首屏判断要不要显示扫描按钮。 */
export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/api/watchlist/status`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return NextResponse.json({ trade_date: "", cached: false, generated_at: "", stale: false, scan: null });
    }
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ trade_date: "", cached: false, generated_at: "", stale: false, scan: null });
  }
}
