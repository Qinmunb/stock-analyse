import { NextRequest, NextResponse } from "next/server";

// 综合分析代理：AI 输出很长（含 reasoning 约 1.2 万 token），
// 实测耗时 60~140 秒，因此超时给到 300 秒。
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const res = await fetch(`${BACKEND}/api/news/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300000),
  });
  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}
