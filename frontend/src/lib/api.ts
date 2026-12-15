// API 调用层 — 通过 Next.js API Routes 代理到 Python 后端
// 浏览器 → /api/* (同源, 无 CORS) → Next.js Server → localhost:8000

export async function fetchBackend<T>(path: string, body?: unknown, timeoutMs = 90000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || err.error || `HTTP ${res.status}`);
    }

    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------
// 本地快照：后端或隧道抖动时，界面仍能读到最后一次成功的数据，
// 并以 stale 标记明示「这不是实时值」。只存 GET 的结果。
// ------------------------------------------------------------

const SNAPSHOT_PREFIX = "pm.snap.";

export interface Snapshot<T> {
  data: T;
  saved_at: string;
}

export function readSnapshot<T>(key: string): Snapshot<T> | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(SNAPSHOT_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Snapshot<T>;
    if (!parsed || typeof parsed !== "object" || !("data" in parsed) || !parsed.saved_at) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSnapshot(key: string, data: unknown): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      SNAPSHOT_PREFIX + key,
      JSON.stringify({ data, saved_at: new Date().toISOString() })
    );
  } catch {
    // 隐私模式 / 配额满：快照是增强项，写不进就放弃
  }
}
