import { NextRequest, NextResponse } from "next/server";
import { swr } from "@/lib/server-cache";

// 板块排行代理：浏览器 → /api/market/sectors → Python 后端
// 冷启动 1.3~1.5 秒（东财不可用时靠新浪降级），加服务端短 TTL 缓存：
// 板块排行变化慢，5 秒内复用、20 秒内返回旧值并后台续期。
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";
const TTL_MS = 5000;
const STALE_MS = 20000;

interface Payload {
  board_type?: string;
  boards?: unknown[];
  error?: string;
  [key: string]: unknown;
}

async function load(boardType: string, sort: string, limit: string, offset: string): Promise<Payload> {
  const query = new URLSearchParams({ board_type: boardType, sort, limit, offset });
  try {
    const res = await fetch(`${BACKEND}/api/market/sectors?${query.toString()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    return (await res.json()) as Payload;
  } catch (e) {
    return {
      board_type: boardType,
      sort,
      as_of: "",
      total: 0,
      boards: [],
      degraded: false,
      source: "",
      error: e instanceof Error ? e.message : "板块数据获取失败",
    };
  }
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const boardType = sp.get("board_type") ?? "industry";
  const sort = sp.get("sort") ?? "change";
  const limit = sp.get("limit") ?? "30";
  const offset = sp.get("offset") ?? "0";

  const key = `sectors:${boardType}:${sort}:${limit}:${offset}`;
  const { value, age } = await swr<Payload>(
    key,
    TTL_MS,
    () => load(boardType, sort, limit, offset),
    STALE_MS
  );
  return NextResponse.json(value, {
    status: 200,
    headers: { "x-cache-age": String(Math.round(age)) },
  });
}
