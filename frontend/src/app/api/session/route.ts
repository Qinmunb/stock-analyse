import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

// 登录 / 登出。
//
// 会话是 httpOnly 签名 cookie（HMAC-SHA256 派生自密码），所以 JS 读不到它，
// 也没法伪造。改密码则所有旧会话立即失效 —— 这是刻意的：改密码要能踢人下线。

const USER = process.env.SITE_USER || "";
const PASS = process.env.SITE_PASSWORD || "";
const COOKIE = "site_auth";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 天

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function sign(user: string): string {
  return createHmac("sha256", PASS).update(`stock-monitor:${user}`).digest("hex");
}

export async function POST(request: NextRequest) {
  if (!USER || !PASS) {
    return NextResponse.json({ error: "站点未配置访问密码" }, { status: 503 });
  }

  let body: { user?: string; password?: string; next?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const u = String(body.user || "");
  const p = String(body.password || "");

  // 两个都要比完，不能用 || 短路。
  const okUser = safeEqual(u, USER);
  const okPass = safeEqual(p, PASS);

  if (!okUser || !okPass) {
    // 不区分「用户名错」和「密码错」，避免被人拿来试探有哪些账号
    return NextResponse.json({ error: "账号或密码不正确" }, { status: 401 });
  }

  // next 只接受站内相对路径，否则会被拿来当开放重定向 ——
  // 攻击者可以构造 /api/session 把你甩到钓鱼站。
  let dest = "/";
  const raw = String(body.next || "");
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) dest = raw;

  const res = NextResponse.json({ ok: true, redirect: dest });
  res.cookies.set(COOKIE, sign(USER), {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    maxAge: MAX_AGE,
    path: "/",
  });
  return res;
}

// 登出：清 cookie 后回登录页。
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}