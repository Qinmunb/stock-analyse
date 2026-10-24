import { NextResponse, type NextRequest } from "next/server";
import {
  createSession,
  destroySession,
  resolveSession,
  SESSION_COOKIE,
} from "@/lib/auth";

// 登录 / 登出 / 查询当前用户。
//
// 会话是 httpOnly token cookie，服务端只存 sha256(token)，库被读走也无法直接
// 冒用 cookie。过期会话在登录时顺手清理，避免表无限膨胀。

export async function POST(request: NextRequest) {
  let body: { user?: string; password?: string; next?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const username = String(body.user || "").trim();
  const password = String(body.password || "");

  // 惰性引入避免 module 顶层初始化数据库
  const { getUserByUsername, verifyPassword, countUsers } = await import("@/lib/auth");

  // 一个账号都没有时：把首次登录当作「设置管理员密码」。
  // 否则你注册前就登不进来，站点成了死锁。
  if (countUsers() === 0) {
    if (username.length < 3) {
      return NextResponse.json({ error: "管理员账号至少 3 个字符" }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "管理员密码至少 8 位" }, { status: 400 });
    }
    const { createUser } = await import("@/lib/auth");
    createUser(username, password, "admin");
    const token = createSession(
      getUserByUsername(username)!.id
    );
    return withCookie(token, body.next, request);
  }

  const u = getUserByUsername(username);
  // 用户不存在也要走一次校验，避免通过响应时间区分「账号不存在」和「密码错」
  const { verifyPassword: verify } = await import("@/lib/auth");
  const okPass = u ? verify(password, u.password_hash) : verify(password, "scrypt$16384$8$1$00$00");

  if (!u || !okPass) {
    return NextResponse.json({ error: "账号或密码不正确" }, { status: 401 });
  }
  if (u.status !== "active") {
    return NextResponse.json({ error: "该账号已被停用，请联系管理员" }, { status: 403 });
  }

  const token = createSession(u.id);
  // 记录登录时间
  const { db } = await import("@/lib/users-db");
  db()
    .prepare("UPDATE users SET last_login_at = ? WHERE id = ?")
    .run(Math.floor(Date.now() / 1000), u.id);

  return withCookie(token, body.next, request);
}

// cookie 要不要带 Secure，必须看**这次请求实际走没走 HTTPS**，不能看 NODE_ENV。
//
// 踩过的坑：这里原本写的是 `process.env.NODE_ENV === "production"`。`next start`
// 下 NODE_ENV 恒为 production，于是不管请求从哪来都发 Secure。本机调试走
// localhost 一直正常（回环被视为可信来源，Secure cookie 照存），但手机通过
// 局域网 http://192.168.1.186:3000 打开时是非安全上下文，浏览器会**静默丢弃**
// 带 Secure 的 cookie —— 服务端返回 200、会话也真的写进了库，手机却没存下
// cookie，下一次请求又被门禁弹回登录页。用户看到的现象是「密码没错，就是
// 登不进去」，而服务端日志一切正常，极难排查。
//
// 隧道（Cloudflare）会带 x-forwarded-proto；直连 https 时看 URL 协议。
function isHttps(request: NextRequest): boolean {
  const fwd = request.headers.get("x-forwarded-proto");
  // 代理链可能是 "https,http" 这种列表，取最靠近客户端的第一段
  if (fwd) return fwd.split(",")[0].trim().toLowerCase() === "https";
  return request.nextUrl.protocol === "https:";
}

function withCookie(token: string, next: string | undefined, request: NextRequest) {
  // next 只接受站内相对路径，否则会被拿来当开放重定向 ——
  // 攻击者可以构造请求把你甩到钓鱼站。
  let dest = "/";
  const raw = String(next || "");
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) dest = raw;

  const res = NextResponse.json({ ok: true, redirect: dest });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request),
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });
  return res;
}

// 当前登录用户
export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const u = token ? resolveSession(token) : null;
  if (!u) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({
    ok: true,
    user: { id: u.id, username: u.username, role: u.role },
  });
}

export async function DELETE(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) destroySession(token);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}