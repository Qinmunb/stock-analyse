import { NextResponse } from "next/server";
import { clientIp } from "@/lib/register-limit";

// 诊断端点：看清 Cloudflare 隧道到底把哪些头传到了源站。
//
// 为什么需要它：注册限流按 IP 计数，而「IP」是从请求头里取的。如果隧道
// 没把真实客户端 IP 传过来，所有人会被算成同一个 IP —— 限流就从
// 「防刷」变成了「全站共用 20 个名额」，第一个注册 20 个人之后所有人都
// 注册不了。这个端点把实际收到的头原样打出来，一眼就能看出对不对。
//
// 只返回头部信息，不含任何用户数据；删掉不影响功能。

export async function GET(request: Request) {
  const h: Record<string, string> = {};
  request.headers.forEach((v, k) => {
    if (/^(cf-|x-forwarded|x-real|forwarded|host|user-agent)/i.test(k)) h[k] = v;
  });
  return NextResponse.json({
    resolvedIp: clientIp(request),
    headers: h,
    nodeEnv: process.env.NODE_ENV,
  });
}