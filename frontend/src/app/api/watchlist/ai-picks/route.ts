import { NextResponse } from "next/server";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

// AI 精选批次的读写代理。GET 只读缓存（毫秒级）；POST 触发一次模型调用，
// 豆包超时上限 240 秒，这里给到 260 秒，别让 Next 先掐断。

export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/api/watchlist/ai-picks`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return NextResponse.json({ batches: [], latest: null, pending: [], summary: null, error: `后端返回 ${res.status}` });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ batches: [], latest: null, pending: [], summary: null, error: "无法连接后端服务" });
  }
}

export async function POST() {
  try {
    const res = await fetch(`${BACKEND}/api/watchlist/ai-picks/run`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(260000),
    });
    return NextResponse.json(await res.json(), { status: res.ok ? 200 : 502 });
  } catch (e) {
    const msg = e instanceof Error && e.name === "TimeoutError" ? "AI 调用超时" : "无法连接后端服务";
    return NextResponse.json({ ok: false, error: msg }, { status: 502 });
  }
}
