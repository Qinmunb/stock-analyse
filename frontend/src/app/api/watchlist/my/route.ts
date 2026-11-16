import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session-user";
import { MAX_WATCH_STOCKS, addWatch, listWatch, removeManyWatch, reorderWatch, validCode } from "@/lib/watch-store";
import { fetchStockQuotes } from "@/lib/stock-quote";

// 「我的自选」读写。
//
// 这是用户自己挑的股票清单，与 /api/watchlist（后端盘后三条件全市场扫描）
// 是两件事，所以路径前缀相同但挂在 /my 下，互不干扰。
//
// 行情与清单分两步：先读库拿到 code 列表，再一次性批量取价。
// 行情失败不影响清单本身 —— 只会让价格显示成「—」，用户的票不会消失。

export const dynamic = "force-dynamic";

async function payload(userId: string) {
  const entries = listWatch(userId);
  if (!entries.length) {
    return { items: [], as_of: new Date().toISOString(), error: null as string | null };
  }
  let quotes = await fetchStockQuotes(entries.map((e) => e.code));
  let error: string | null = null;
  // 腾讯整体不通时的兜底：至少把名字与顺序返回，别让页面白屏
  if (quotes.every((q) => !q.ok)) {
    error = "行情源暂时不可用";
    quotes = [];
  }
  const qmap = new Map(quotes.map((q) => [q.code, q]));
  const items = entries.map((e) => {
    const q = qmap.get(e.code);
    return {
      code: e.code,
      name: e.name || q?.name || e.code,
      quote_name: q?.name || "",
      price: q?.price ?? null,
      change: q?.change ?? null,
      change_pct: q?.change_pct ?? null,
      high: q?.high ?? null,
      low: q?.low ?? null,
      turnover_rate: q?.turnover_rate ?? null,
      amount: q?.amount ?? null,
      market_cap: q?.market_cap ?? null,
      quote_time: q?.time ?? null,
      quoted: Boolean(q?.ok),
    };
  });
  return { items, as_of: new Date().toISOString(), error };
}

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(await payload(currentUserId(request)));
  } catch (err) {
    return NextResponse.json(
      { items: [], as_of: new Date().toISOString(), error: (err as Error).message },
      { status: 200 }
    );
  }
}

export async function POST(request: NextRequest) {
  const userId = currentUserId(request);
  let body: { code?: string; name?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }
  const code = String(body.code || "").trim();
  const name = String(body.name || "").trim().slice(0, 24);
  if (!validCode(code)) {
    return NextResponse.json({ error: "股票代码必须是 6 位数字" }, { status: 400 });
  }
  // 名字允许前端没带：去行情源补一次，仍失败就退回代码本身
  let finalName = name;
  if (!finalName) {
    const [q] = await fetchStockQuotes([code]);
    finalName = q?.ok ? q.name : code;
  }
  const added = addWatch(userId, code, finalName);
  return NextResponse.json(
    added
      ? { ok: true, added, code, name: finalName }
      : { ok: true, added, code, name: finalName, warning: `自选最多 ${MAX_WATCH_STOCKS} 只` },
    { status: 200 }
  );
}

export async function DELETE(request: NextRequest) {
  const userId = currentUserId(request);
  // 单只 ?code=600000；批量 ?codes=600000,000001（自选页「管理」模式）
  const single = request.nextUrl.searchParams.get("code") || "";
  const batch = request.nextUrl.searchParams.get("codes") || "";
  const codes = batch
    ? batch.split(",").map((c) => c.trim())
    : [single.trim()];
  const clean = [...new Set(codes.filter(validCode))];
  if (!clean.length) {
    return NextResponse.json({ error: "股票代码不合法" }, { status: 400 });
  }
  const removed = removeManyWatch(userId, clean);
  return NextResponse.json({ ok: true, removed });
}

export async function PATCH(request: NextRequest) {
  const userId = currentUserId(request);
  let body: { codes?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }
  const codes = Array.isArray(body.codes) ? body.codes.map(String) : [];
  if (!codes.length) {
    return NextResponse.json({ error: "需要 codes 数组" }, { status: 400 });
  }
  return NextResponse.json({ ok: true, updated: reorderWatch(userId, codes) });
}
