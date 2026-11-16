import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session-user";
import { autoRemoveFailedAiPicks } from "@/lib/ai-cleanup";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

// AI 精选批次的读写代理。GET 只读缓存（毫秒级）；POST 触发一次模型调用，
// 豆包超时上限 240 秒，这里给到 260 秒，别让 Next 先掐断。
//
// GET 顺带执行「验证失败自动移出自选」（2026-11-06）：打开筛选页就会调
// 这个接口，是清理最自然的触发点；app_kv 游标保证每条验证只删一次。

export async function GET(request: NextRequest) {
  try {
    const res = await fetch(`${BACKEND}/api/watchlist/ai-picks`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return NextResponse.json({ batches: [], latest: null, pending: [], summary: null, error: `后端返回 ${res.status}` });
    }
    const payload = await res.json();
    const autoRemoved = await autoRemoveFailedAiPicks(currentUserId(request), payload);
    return NextResponse.json({ ...payload, auto_removed: autoRemoved });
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

    // 先按文本读，再尝试解析 JSON。
    // 后端 500 时 FastAPI 给的是 text/plain 的 "Internal Server Error"，
    // 直接 res.json() 会抛异常、被下面 catch 说成「无法连接后端服务」——
    // 那会把「连上了但后端报错」误报成「连不上」，排障时方向全错。
    const text = await res.text();
    try {
      return NextResponse.json(JSON.parse(text), { status: res.ok ? 200 : 502 });
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error: `后端返回 ${res.status}（非 JSON 响应）`,
          backend_status: res.status,
          backend_body: text.slice(0, 300),
        },
        { status: res.ok ? 200 : 502 },
      );
    }
  } catch (e) {
    const msg = e instanceof Error && e.name === "TimeoutError" ? "AI 调用超时" : "无法连接后端服务";
    return NextResponse.json({ ok: false, error: msg }, { status: 502 });
  }
}
