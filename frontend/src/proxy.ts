import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

// 站点访问密码。
//
// 为什么需要：这个项目对外暴露的是「用我的豆包付费 Key 调 AI」+ 全市场扫描接口，
// 本身没有用户体系。只要域名解析出去，任何人拿到地址就能直接刷 —— 白嫖 API 额度、
// 还可能被拿来灌垃圾请求。所以域名一旦对外，必须有这一层。
//
// 密钥来自环境变量 SITE_USER / SITE_PASSWORD（写进 .env.local，不进 git）。
// 本地开发（localhost）默认放行，不影响平时 npm run dev。
//
// 注意：这个 Next 版本 middleware 已改名 proxy，函数名必须叫 proxy
// （见 AGENTS.md 里的版本提醒）。

const USER = process.env.SITE_USER || "";
const PASS = process.env.SITE_PASSWORD || "";

// 没配密码就等于没上锁。这种情况绝不能默默放行整个公网 ——
// 但也不能在开发机上直接卡死，所以只在「确实是外部访问」时报错。
const ENABLED = USER !== "" && PASS !== "";

function isLocal(host: string) {
  const h = host.split(":")[0].toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

// 会话 cookie 用「密码的 HMAC」当值，而不是用户名。
// 用户名是公开信息，若 cookie 只存用户名，别人在浏览器里手动加一个
// site_auth=xxx 就能直接绕过密码。这里存的是只有服务端算得出来的签名，
// 猜不出来也伪造不了；改密码则所有会话立即失效。
function sign(user: string): string {
  return createHmac("sha256", PASS).update(`stock-monitor:${user}`).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!ENABLED) {
    if (process.env.NODE_ENV === "production" && !isLocal(request.headers.get("host") || "")) {
      return new NextResponse("站点尚未配置访问密码，已拒绝对外服务。", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return NextResponse.next();
  }

  // 登录页成功后的会话 cookie
  const cookie = request.cookies.get("site_auth")?.value || "";
  if (cookie && safeEqual(cookie, sign(USER))) {
    return NextResponse.next();
  }

  // 浏览器原生 Basic Auth 弹窗
  const auth = request.headers.get("authorization");
  if (auth && auth.startsWith("Basic ")) {
    const decoded = Buffer.from(auth.slice(6), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    const u = decoded.slice(0, idx);
    const p = decoded.slice(idx + 1);
    if (safeEqual(u, USER) && safeEqual(p, PASS)) return NextResponse.next();
  }

  // 登录接口必须放行，否则用户根本没有机会登录 —— 它自己就是入口。
  if (pathname === "/api/session" || pathname === "/login") {
    return NextResponse.next();
  }

  // API 请求不弹浏览器登录框（XHR 带不来 Basic Auth 弹窗），直接 401，
  // 由登录页接管。
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/")) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  return new NextResponse(null, {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="Stock Monitor", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};