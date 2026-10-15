import { NextResponse } from "next/server";

// 后端健康检查代理。
//
// 页面上的「服务在线 / 未连接」指示灯原来直接 fetch("http://127.0.0.1:8000/api/health")，
// 那只在开发时成立：部署到域名后浏览器在用户机器上跑，127.0.0.1 指的是用户自己
// 的电脑，必然连不上，指示灯会永远显示「服务未连接」。
//
// 改成走同源 /api/health，由 Next.js 服务端去问本机 8000 —— 对外只暴露一个域名，
// 不需要额外开端口，也不用处理跨域。
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/api/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return NextResponse.json({ ok: false }, { status: 503 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
