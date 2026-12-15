import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 构建版本探针：返回本次构建的 BUILD_ID。
//
// 为什么需要它：App Router 的客户端 bundle 与 SSR/RSC 产物是同一构建内互相绑定的。
// 部署新构建后，用户旧标签页里跑的还是旧 JS，它去请求新构建的 RSC/chunk 就必然错配，
// 表现为「点了导航不跳转 / 页面卡住」。前端 BuildVersionGuard 定时轮询本接口，
// 一旦发现线上 BUILD_ID 变了就让页面整页刷新，自动换到新构建。
//
// BUILD_ID 从 .next/BUILD_ID 读（next build 产物，next start 的 cwd 即项目根）。
// 读不到时返回 "unknown"，前端据此不做任何动作（宁可不动，也不能误刷新）。
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  let buildId = "unknown";
  try {
    buildId = readFileSync(join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim() || "unknown";
  } catch {
    buildId = "unknown";
  }
  return NextResponse.json(
    { buildId },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
