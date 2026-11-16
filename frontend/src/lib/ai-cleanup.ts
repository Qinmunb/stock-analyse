import { db } from "@/lib/users-db";
import { listWatch, removeWatch } from "@/lib/watch-store";

// AI 精选 · 验证失败自动移出自选。
//
// 链路：AI 精选的 5 只票自动进了自选；次日扫描时后端 ai_pick_service.auto_validate
// 逐只对账（次日收盘上涨=对，否则=错）。这里负责「错」的那部分善后：
// 把验证失败的票从当前账号的自选里删掉，正好对上「自动入自选」的闭环 ——
// 选错的票不配继续占着自选位。
//
// 为什么在前端做而不是后端：自选库（users.db）在 Next 进程内（见 users-db.ts
// 顶部注释），后端 uvicorn 碰不到它。
//
// 为什么用 app_kv 记「处理到哪条验证」而不是删完就完：验证记录是持久的，
// 如果不记进度，用户手动把某只失败票加回来自选后，下次请求又会把它删掉，
// 「手动加回」这个动作就失效了。按验证的 evaluated_at 做游标，每条验证
// 只消费一次；游标之前的失败票不再触碰。

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";
const KV_KEY = "ai_failed_cleaned_until";

export interface AiAutoRemoved {
  code: string;
  name: string;
  /** 次日涨跌幅（验证判定依据），展示用 */
  next_change_pct: number;
}

interface AiValidationLike {
  trade_date: string;
  evaluated_at?: string;
  results?: { code: string; name?: string; next_change_pct: number; correct: boolean }[];
}

interface AiBatchLike {
  trade_date: string;
  validation?: AiValidationLike | null;
}

interface AiPayloadLike {
  batches?: AiBatchLike[];
  [key: string]: unknown;
}

function getKv(userId: string, key: string): string {
  const row = db()
    .prepare("SELECT value FROM app_kv WHERE user_id = ? AND key = ?")
    .get(userId, key) as { value: string } | undefined;
  return row?.value ?? "";
}

function setKv(userId: string, key: string, value: string): void {
  db()
    .prepare(
      "INSERT INTO app_kv (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    )
    .run(userId, key, value, Math.floor(Date.now() / 1000));
}

/**
 * 消费所有「游标之后」的验证结果，把其中失败的票移出当前账号自选。
 *
 * payload 可传入刚从后端取到的 ai-picks 响应，避免重复请求；
 * 后端不可用 / 没有新验证时静默返回空数组（清理是锦上添花，不能挡主流程）。
 */
export async function autoRemoveFailedAiPicks(
  userId: string,
  payload?: AiPayloadLike
): Promise<AiAutoRemoved[]> {
  try {
    let fetched: AiPayloadLike | undefined = payload;
    if (!fetched) {
      const res = await fetch(`${BACKEND}/api/watchlist/ai-picks`, {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return [];
      fetched = await res.json();
    }
    const data = fetched as AiPayloadLike;

    const batches = (data.batches || []).filter((b) => b.validation?.evaluated_at);
    if (!batches.length) return [];
    const mark = getKv(userId, KV_KEY);
    // evaluated_at 是 "YYYY-MM-DD HH:MM:SS"，字典序即时间序
    const pending = batches
      .filter((b) => (b.validation?.evaluated_at || "") > mark)
      .sort((a, b) =>
        (a.validation?.evaluated_at || "") < (b.validation?.evaluated_at || "") ? -1 : 1
      );
    if (!pending.length) return [];

    const owned = new Set(listWatch(userId).map((e) => e.code));
    if (!owned.size) {
      // 自选是空的也没关系：游标仍要推进，否则第一只加自选的失败票会被旧账清掉
      setKv(userId, KV_KEY, pending[pending.length - 1].validation?.evaluated_at || "");
      return [];
    }

    const removed: AiAutoRemoved[] = [];
    for (const batch of pending) {
      for (const r of batch.validation?.results || []) {
        if (r.correct) continue;
        if (!owned.has(r.code)) continue;
        if (removeWatch(userId, r.code)) {
          owned.delete(r.code);
          removed.push({
            code: r.code,
            name: r.name || r.code,
            next_change_pct: r.next_change_pct,
          });
        }
      }
    }
    const newest = pending[pending.length - 1].validation?.evaluated_at || "";
    setKv(userId, KV_KEY, newest);
    return removed;
  } catch {
    return [];
  }
}
