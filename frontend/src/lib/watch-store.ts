import { db } from "@/lib/users-db";

// 用户自选股的持久化。与账号库同库（node:sqlite），理由见 users-db.ts 顶部注释：
// 认证与自选都需要在 Next 进程内读写，放 Python 后端会让「打开页面」反过来依赖后端在线。
//
// 一张表两列主键（user_id, code）：同一只票不会被同一用户重复加入。
// 行情不落库 —— 价格每分钟都在变，落库只会立刻过期，读取时按 code 现取。

export interface WatchEntry {
  code: string;
  name: string;
  sort_order: number;
  created_at: number;
}

/** A 股 6 位代码。沪 60/68/90，深 00/30/20，北 43/83/87/92 都在其中。 */
const CODE_RE = /^\d{6}$/;

/** 单个账号的自选上限。行情批量请求每 40 只一批，200 只已是合理边界；
 * 预警还要逐只取日 K，没有上限会让一次刷新放大成几百个上游请求。 */
export const MAX_WATCH_STOCKS = 200;

export function validCode(code: string): boolean {
  return CODE_RE.test(code);
}

/** 把用户自选按加入顺序取出。 */
export function listWatch(userId: string): WatchEntry[] {
  const rows = db()
    .prepare(
      "SELECT code, name, sort_order, created_at FROM user_watchlist WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC"
    )
    .all(userId) as unknown as WatchEntry[];
  return rows;
}

/** 加入自选（幂等）。返回 true 表示这次真的新增了。 */
export function addWatch(userId: string, code: string, name: string): boolean {
  const d = db();
  const count = (
    d.prepare("SELECT COUNT(*) AS c FROM user_watchlist WHERE user_id = ?").get(userId) as unknown as { c: number }
  ).c;
  if (count >= MAX_WATCH_STOCKS) return false;
  // MAX(sort_order)+1 让新加的排到最后；表为空时从 0 开始。
  const next = (
    d
      .prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM user_watchlist WHERE user_id = ?")
      .get(userId) as unknown as { n: number }
  ).n;
  const info = d
    .prepare(
      "INSERT OR IGNORE INTO user_watchlist (user_id, code, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?)"
    )
    .run(userId, code, name, next, Math.floor(Date.now() / 1000));
  return Number(info.changes) > 0;
}

/** 移出自选。返回 true 表示确实删掉了。 */
export function removeWatch(userId: string, code: string): boolean {
  const info = db()
    .prepare("DELETE FROM user_watchlist WHERE user_id = ? AND code = ?")
    .run(userId, code);
  return Number(info.changes) > 0;
}

/** 批量移出（自选页「管理」模式）。返回实际删除的只数；非法代码直接跳过。 */
export function removeManyWatch(userId: string, codes: string[]): number {
  const stmt = db().prepare("DELETE FROM user_watchlist WHERE user_id = ? AND code = ?");
  let n = 0;
  for (const code of codes) {
    if (!validCode(code)) continue;
    if (Number(stmt.run(userId, code).changes) > 0) n += 1;
  }
  return n;
}

/** 整表替换顺序（拖拽排序 / 手动上移）。只认已存在的 code，多余的忽略。 */
export function reorderWatch(userId: string, codes: string[]): number {
  const d = db();
  const owned = new Set(listWatch(userId).map((r) => r.code));
  const stmt = d.prepare("UPDATE user_watchlist SET sort_order = ? WHERE user_id = ? AND code = ?");
  let n = 0;
  codes.forEach((code, i) => {
    if (!owned.has(code)) return;
    stmt.run(i, userId, code);
    n += 1;
  });
  return n;
}

/** 某只票被谁加过 —— 用于首页/板块页判断「已在自选」高亮。 */
export function hasWatch(userId: string, code: string): boolean {
  const row = db()
    .prepare("SELECT 1 AS hit FROM user_watchlist WHERE user_id = ? AND code = ?")
    .get(userId, code) as unknown as { hit: number } | undefined;
  return Boolean(row);
}
