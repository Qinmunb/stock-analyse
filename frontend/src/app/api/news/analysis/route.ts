import { NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/**
 * 探测后端是否已缓存当日 AI 研判结果。命中时首屏可以直接上屏，
 * 不必让用户再等一次 70~130 秒的模型调用。
 */
export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/api/news/analysis?include_breadth=true`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return NextResponse.json({ cached: false, analysis: null });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ cached: false, analysis: null });
  }
}
