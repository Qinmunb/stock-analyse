import { resolveSession, SESSION_COOKIE } from "@/lib/auth";
import type { NextRequest } from "next/server";

// 当前请求的自选股归属者。
//
// 线上（隧道 / 局域网 + 登录）走真实 user id；本机回环访问时 proxy 直接放行，
// 没有 cookie，这时统一落到占位 id "local" —— 保证开发机打开就能用，不必先登录。
// 注意 users 表里没有 "local" 这条记录，所以 user_watchlist 刻意不加外键。

export const LOCAL_USER_ID = "local";

export function currentUserId(request: NextRequest): string {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return LOCAL_USER_ID;
  const user = resolveSession(token);
  return user?.id ?? LOCAL_USER_ID;
}
