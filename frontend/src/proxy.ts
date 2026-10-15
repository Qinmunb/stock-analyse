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
// 这个 Next 版本 middleware 已改名 proxy，函数名必须叫 proxy（见 AGENTS.md）。
//
// 为什么不用浏览器原生 Basic Auth 弹窗：
//   试过一版，返回 401 + WWW-Authenticate，结果是浏览器弹出一个系统级的
//   白底灰框（「登录以访问此站点」），样式完全不受控制，跟站点的深色
//   金融终端风格打架，而且在部分 App 内置浏览器里根本不弹。用户看到的是
//   一个「坏了的网站」，不是「需要登录」。
//   现在改成站内 /login 页：未登录一律 307 到登录页，登录后走签名 cookie。
//   样式、体验、报错提示都在我们自己手里。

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
  const { pathname, search } = request.nextUrl;

  if (!ENABLED) {
    if (process.env.NODE_ENV === "production" && !isLocal(request.headers.get("host") || "")) {
      return new NextResponse("站点尚未配置访问密码，已拒绝对外服务。", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return NextResponse.next();
  }

  // 登录页本身、以及登录/登出接口永远放行 —— 否则没有入口，也没有出路。
  if (pathname === "/login" || pathname === "/api/session") {
    return NextResponse.next();
  }

  // 已经登录（签名 cookie）就放行
  const cookie = request.cookies.get("site_auth")?.value || "";
  if (cookie && safeEqual(cookie, sign(USER))) {
    return NextResponse.next();
  }

  // 页面请求 -> 送去登录页。原路径记在 ?next= 里，登录后自动跳回去。
  if (!pathname.startsWith("/api/") && !pathname.startsWith("/_next/")) {
    const target = pathname + search;
    const dest = new URL("/login", request.url);
    if (target && target !== "/") dest.searchParams.set("next", target);
    return NextResponse.redirect(dest, 307);
  }

  // API / 静态资源请求返回 401：XHR 不会自动跳登录页，交给客户端处理。
  // 静态资源返回 401 会让页面变成一堆加载失败的图标，所以给 403 更明确。
  if (pathname.startsWith("/_next/")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  return new NextResponse("Unauthorized", { status: 401 });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};