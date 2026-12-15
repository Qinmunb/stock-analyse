import { NextRequest, NextResponse } from "next/server";
import { swr } from "@/lib/server-cache";

// 盘中市场总览代理：浏览器 → /api/market/overview → Python 后端
// 全市场宽度快照较重（冷启动 2~3 秒），所以这里加一层服务端短 TTL 缓存：
//   - 2 秒内直接命中（同一秒内多个客户端只打后端一次）
//   - 2~10 秒返回旧值 + 后台续期（用户不再排队等）
//   - 超过 10 秒才同步等待上游
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";
const TTL_MS = 2000;
const STALE_MS = 10000;

interface Payload {
  as_of?: string;
  [key: string]: unknown;
}

const EMPTY = (message: string): Payload => ({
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
  error: message,
});

async function load(includeBreadth: string): Promise<Payload> {
  try {
    const res = await fetch(
      `${BACKEND}/api/market/overview?include_breadth=${encodeURIComponent(includeBreadth)}`,
      { cache: "no-store", signal: AbortSignal.timeout(30000) }
    );
    const data = (await res.json()) as Payload;
    return data;
  } catch (e) {
    // 上游不可用时返回空结构，让界面按「数据源不可用」渲染，
    // 而不是把它当成请求本身失败。
    return EMPTY(e instanceof Error ? e.message : "市场数据获取失败");
  }
}

export async function GET(request: NextRequest) {
  const includeBreadth = request.nextUrl.searchParams.get("include_breadth") ?? "true";
  const key = `overview:${includeBreadth}`;
  const { value, age } = await swr<Payload>(key, TTL_MS, () => load(includeBreadth), STALE_MS);
  return NextResponse.json(value, {
    status: 200,
    headers: { "x-cache-age": String(Math.round(age)) },
  });
}
