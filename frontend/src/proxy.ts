import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { resolveSession, SESSION_COOKIE } from "@/lib/auth";

// 站点门禁：登录校验 + 注册开关。
//
// 为什么用多用户库而不是单一密码：
//   开放注册之后，必须能区分「谁是谁」——否则顶栏显示什么、登录后回到哪里、
//   以后要不要按人统计用量，全都无从谈起。账号存在 node:sqlite 里，
//   和认证逻辑同进程（proxy 默认就是 Node runtime），不依赖后端 uvicorn 在线：
//   后端挂了不该导致谁都登不进来。
//
// 为什么不用浏览器原生 Basic Auth 弹窗：
//   试过一版，返回 401 + WWW-Authenticate，结果是浏览器弹出一个系统级的
//   白底灰框（「登录以访问此站点」），样式完全不受控制，跟站点的深色
//   金融终端风格打架，而且在部分 App 内置浏览器里根本不弹。用户看到的是
//   一个「坏了的网站」，不是「需要登录」。现在改成站内 /login 页。
//
// 这个 Next 版本 middleware 已改名 proxy，函数名必须叫 proxy（见 AGENTS.md）。

// 站点没开账号体系（比如 .env.local 还没配）时的应急通道：
// 只有 SITE_PASSWORD 存在才生效，此时沿用旧的单密码模式。
const LEGACY_USER = process.env.SITE_USER || "";
const LEGACY_PASS = process.env.SITE_PASSWORD || "";
const LEGACY = LEGACY_USER !== "" && LEGACY_PASS !== "";

function isLocal(host: string) {
  const h = host.split(":")[0].toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

/** 用户是否已登录（多用户库或旧单密码模式） */
function authed(request: NextRequest): boolean {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token && resolveSession(token)) return true;

  if (LEGACY) {
    // 旧 cookie：HMAC(密码)
    const cookie = request.cookies.get("site_auth")?.value || "";
    if (cookie) {
      const expect = createHmac("sha256", LEGACY_PASS)
        .update(`stock-monitor:${LEGACY_USER}`)
        .digest("hex");
      try {
        const a = Buffer.from(cookie);
        const b = Buffer.from(expect);
        if (a.length === b.length && timingSafeEqual(a, b)) return true;
      } catch {
        /* 落回未登录 */
      }
    }
    // 浏览器原生 Basic Auth
    const auth = request.headers.get("authorization");
    if (auth && auth.startsWith("Basic ")) {
      try {
        const decoded = Buffer.from(auth.slice(6), "base64").toString("utf8");
        const i = decoded.indexOf(":");
        if (decoded.slice(0, i) === LEGACY_USER && decoded.slice(i + 1) === LEGACY_PASS) return true;
      } catch {
        /* 落回未登录 */
      }
    }
  }
  return false;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 本机开发不受门禁影响
  if (isLocal(request.headers.get("host") || "")) return NextResponse.next();

  // 登录页、注册页、以及认证接口永远放行 —— 否则没有入口
  if (
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/api/session" ||
    pathname === "/api/auth/register" ||
    pathname === "/api/debug/ip"
  ) {
    return NextResponse.next();
  }

  // PWA 静态资源放行：manifest 与图标不含任何数据，而浏览器安装流程
  // （抓 manifest / 图标 / 截取启动画面）不带登录 cookie —— 拦住它们
  // 等于永远装不上 PWA。线上曾因这条缺失把 manifest 307 到 /login。
  // .well-known/assetlinks.json 是安卓 APK（TWA）的网址验证文件，同样公开。
  //
  // sw.js 必须放行：浏览器注册 Service Worker 时不带 cookie，被拦成 307 的话
  // register() 直接 reject，而 SwRegister.tsx 里是 .catch(() => {}) ——
  // 线上表现为「PWA 永远装不上、控制台一片安静」，极难排查。
  // workbox-*.js 是将来换 workbox 时的运行时，一并放行免得再踩一次。
  if (
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    pathname.startsWith("/workbox-") ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/.well-known/")
  ) {
    return NextResponse.next();
  }

  if (authed(request)) return NextResponse.next();

  // 页面请求 -> 送去登录页。原路径记在 ?next= 里，登录后自动跳回去。
  if (!pathname.startsWith("/api/") && !pathname.startsWith("/_next/")) {
    const target = pathname + search;
    const dest = new URL("/login", request.url);
    if (target && target !== "/") dest.searchParams.set("next", target);
    return NextResponse.redirect(dest, 307);
  }

  // API / 静态资源返回 401：XHR 不会自动跳登录页，交给客户端处理。
  // 静态资源返回 401 会让页面变成一堆加载失败的图标，所以给 403 更明确。
  if (pathname.startsWith("/_next/")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  return new NextResponse("Unauthorized", { status: 401 });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};