import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { db, type UserRow } from "./users-db";

// 密码哈希与会话。
//
// 哈希用 scrypt（N=16384）而不是中转站那套「加盐 sha256」：
//   sha256 太快了，现代显卡每秒能试几百亿次 —— 一旦库泄露（备份落到网盘、
//   被人拿到 sqlite 文件），纯 sha256 几分钟就能爆破出弱密码。scrypt 是
//   内存硬函数，成本可调，是口令存储的正确默认。格式 scrypt$N$r$p$salt$hash。
//
// 会话 token 存 sha256 而不是明文：库被读走也无法直接冒用 cookie
// （还要过一层 sha256 才能对上），且查库按 hash 索引更快。

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_TTL = 30 * 86400; // 30 天
export const SESSION_COOKIE = "stock_session";

/* ------------------------------- 密码 ------------------------------- */

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  const key = scryptSync(pw, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt}$${key.toString("hex")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  try {
    const [scheme, N, r, p, salt, hash] = String(stored).split("$");
    if (scheme !== "scrypt") return false;
    const key = scryptSync(pw, salt, Number(hash.length) / 2, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
    });
    const expected = Buffer.from(hash, "hex");
    if (expected.length !== key.length) return false;
    return timingSafeEqual(expected, key);
  } catch {
    return false;
  }
}

/* ------------------------------- 用户 ------------------------------- */

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,24}$/;

export function validUsername(u: unknown): u is string {
  return typeof u === "string" && USERNAME_RE.test(u);
}

export function getUserByUsername(username: string): UserRow | undefined {
  return db()
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(username) as UserRow | undefined;
}

export function getUserById(id: string): UserRow | undefined {
  return db()
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(id) as UserRow | undefined;
}

export function createUser(
  username: string,
  password: string,
  role: "admin" | "user" = "user"
): UserRow {
  const id = randomBytes(12).toString("hex");
  const now = Math.floor(Date.now() / 1000);
  db()
    .prepare(
      `INSERT INTO users(id, username, password_hash, role, status, created_at)
       VALUES (?, ?, ?, ?, 'active', ?)`
    )
    .run(id, username, hashPassword(password), role, now);
  return getUserById(id)!;
}

export function countUsers(): number {
  const r = db().prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
  return r.c;
}

/* ------------------------------ 会话 ------------------------------ */

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(userId: string): string {
  const token = randomBytes(32).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  db()
    .prepare("INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(tokenHash(token), userId, now, now + SESSION_TTL);
  return token;
}

export function resolveSession(token: string): UserRow | null {
  const h = tokenHash(token);
  const row = db()
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`
    )
    .get(h, Math.floor(Date.now() / 1000)) as UserRow | undefined;
  if (!row) return null;
  if (row.status !== "active") return null;
  return row;
}

export function destroySession(token: string): void {
  db().prepare("DELETE FROM sessions WHERE token = ?").run(tokenHash(token));
}

/** 清掉过期会话。每次校验时顺手做，避免表无限膨胀。 */
export function sweepSessions(): void {
  db()
    .prepare("DELETE FROM sessions WHERE expires_at <= ?")
    .run(Math.floor(Date.now() / 1000));
}