import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

// 登录：校验站点密码，成功后下发签名会话 cookie。
//
// 浏览器原生 Basic Auth 弹窗其实已经能挡住大部分人，但有两个问题：
// 1. 部分环境（App 内置浏览器、XHR）根本不弹那个框，体验像"网站坏了"；
// 2. 用户每次清 cookie 要重输。
// 这里做一层自己的登录页：输一次密码，之后用签名 cookie 维持。
// Basic Auth 那条路仍然保留，两条路都能进。

const USER = process.env.SITE_USER || "";
const PASS = process.env.SITE_PASSWORD || "";

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export async function POST(request: NextRequest) {
  if (!USER || !PASS) {
    return NextResponse.json({ error: "站点未配置访问密码" }, { status: 503 });
  }

  let body: { user?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const u = String(body.user || "");
  const p = String(body.password || "");

  // 两个都要比，且不能用 || 短路 —— 否则先匹配上的那位不再比对，
  // 比较耗时泄露信息（这里风险很低，但习惯要养好）。
  const okUser = safeEqual(u, USER);
  const okPass = safeEqual(p, PASS);

  if (!okUser || !okPass) {
    // 不给"用户名错"还是"密码错"的区分，避免试探用户名
    return NextResponse.json({ error: "账号或密码不正确" }, { status: 401 });
  }

  const token = createHmac("sha256", PASS).update(`stock-monitor:${USER}`).digest("hex");
  const res = NextResponse.json({ ok: true });
  res.cookies.set("site_auth", token, {
    httpOnly: true,
    sameSite: "lax",
    // 开发时是 http，所以不能只靠 Secure；这里给 30 天
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });
  return res;
}