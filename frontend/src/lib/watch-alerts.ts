import { db } from "@/lib/users-db";

// 自选预警规则。默认规则是“全局默认值”，用户可在 /alerts 覆盖。
// 只保存规则，不保存触发历史；触发结果每次由行情 + 日 K 现算，
// 避免把瞬时价格写进库后无法判断数据时效。

export interface AlertRule {
  user_id: string;
  code: string;
  /** 跌破当日 5 日线 */
  break_ma5: boolean;
  /** 跌破当日 10 日线 */
  break_ma10: boolean;
  /** 当日涨幅 >= 阈值；null 表示不启用 */
  rise_pct: number | null;
  /** 当日跌幅 <= -阈值；null 表示不启用 */
  fall_pct: number | null;
  updated_at: number;
}

export interface PartialAlertRule {
  break_ma5?: boolean;
  break_ma10?: boolean;
  rise_pct?: number | null;
  fall_pct?: number | null;
}

export const DEFAULT_RULE: Omit<AlertRule, "user_id" | "code" | "updated_at"> = {
  break_ma5: true,
  break_ma10: false,
  rise_pct: 5,
  fall_pct: 5,
};

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function pct(value: unknown, fallback: number | null): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const n = Math.max(0, Math.min(20, value));
  return n;
}

function rowToRule(row: Record<string, unknown>): AlertRule {
  return {
    user_id: String(row.user_id),
    code: String(row.code),
    break_ma5: Boolean(row.break_ma5),
    break_ma10: Boolean(row.break_ma10),
    rise_pct: row.rise_pct === null || row.rise_pct === undefined ? null : Number(row.rise_pct),
    fall_pct: row.fall_pct === null || row.fall_pct === undefined ? null : Number(row.fall_pct),
    updated_at: Number(row.updated_at),
  };
}

export function listAlertRules(userId: string): AlertRule[] {
  const rows = db()
    .prepare(
      "SELECT user_id, code, break_ma5, break_ma10, rise_pct, fall_pct, updated_at FROM user_alert_rules WHERE user_id = ?"
    )
    .all(userId) as unknown as Record<string, unknown>[];
  return rows.map(rowToRule);
}

/** 规则跟随自选：没有显式规则的股票使用默认规则。 */
export function getAlertMap(userId: string, codes: string[]): Map<string, AlertRule> {
  const map = new Map<string, AlertRule>();
  for (const rule of listAlertRules(userId)) {
    if (codes.includes(rule.code)) map.set(rule.code, rule);
  }
  return map;
}

export function upsertAlertRule(userId: string, code: string, partial: PartialAlertRule): AlertRule {
  const existing = listAlertRules(userId).find((rule) => rule.code === code);
  const merged = {
    break_ma5: bool(partial.break_ma5, existing?.break_ma5 ?? DEFAULT_RULE.break_ma5),
    break_ma10: bool(partial.break_ma10, existing?.break_ma10 ?? DEFAULT_RULE.break_ma10),
    rise_pct: pct(partial.rise_pct === undefined ? existing?.rise_pct ?? DEFAULT_RULE.rise_pct : partial.rise_pct, DEFAULT_RULE.rise_pct),
    fall_pct: pct(partial.fall_pct === undefined ? existing?.fall_pct ?? DEFAULT_RULE.fall_pct : partial.fall_pct, DEFAULT_RULE.fall_pct),
  };
  const now = Math.floor(Date.now() / 1000);
  db()
    .prepare(
      `INSERT INTO user_alert_rules(user_id, code, break_ma5, break_ma10, rise_pct, fall_pct, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, code) DO UPDATE SET
         break_ma5 = excluded.break_ma5,
         break_ma10 = excluded.break_ma10,
         rise_pct = excluded.rise_pct,
         fall_pct = excluded.fall_pct,
         updated_at = excluded.updated_at`
    )
    .run(
      userId,
      code,
      merged.break_ma5 ? 1 : 0,
      merged.break_ma10 ? 1 : 0,
      merged.rise_pct,
      merged.fall_pct,
      now
    );
  return {
    user_id: userId,
    code,
    ...merged,
    updated_at: now,
  };
}

export function deleteAlertRule(userId: string, code: string): void {
  db()
    .prepare("DELETE FROM user_alert_rules WHERE user_id = ? AND code = ?")
    .run(userId, code);
}
