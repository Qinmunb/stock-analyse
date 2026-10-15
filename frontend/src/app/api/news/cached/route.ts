import { NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/** 探测后端是否已有热新闻缓存，用于首屏免点击自动上屏。冷缓存返回 cached:false。 */
export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/api/news/cached`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return NextResponse.json({ cached: false, fetch_time: "", total_items: 0 });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ cached: false, fetch_time: "", total_items: 0 });
  }
}
