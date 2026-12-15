// 服务端短 TTL 缓存（stale-while-revalidate + 单飞）
//
// 为什么需要：
//   行情类代理（overview / sectors / rank / indices）每次请求都要打上游，
//   多个客户端同时刷新时上游会被打 N 次，而它们对「同一秒内的数据」完全一样。
//   冷启动时 overview 要 2.6s，浏览器侧看到的就是白屏等待。
//
// 策略：
//   - ttlMs 内直接命中，零延迟返回；
//   - ttlMs ~ staleMs 之间返回旧值，同时后台悄悄续期（用户永远不排队）；
//   - 超过 staleMs 才同步等待上游；
//   - 同一 key 并发请求只打一次上游（单飞），避免「刷新按钮连点」放大流量。
//
// 只用于 GET 的公开行情数据。带用户身份的内容（自选、AI 甄选）不能进这里。

interface Entry {
  at: number;
  value: unknown;
  pending: Promise<unknown> | null;
}

const store = new Map<string, Entry>();

/** 缓存条数上限：key 是路由 + 查询串，正常只有个位数，留余量即可。 */
const MAX_ENTRIES = 200;

function evictIfNeeded() {
  if (store.size <= MAX_ENTRIES) return;
  // Map 迭代顺序 = 插入顺序，删最老的即可
  const oldest = store.keys().next();
  if (!oldest.done) store.delete(oldest.value);
}

export interface CacheResult<T> {
  value: T;
  /** 命中时是数据年龄（ms）；未命中为 0。 */
  age: number;
}

/**
 * @param key     缓存键（同一路由不同参数要用不同 key）
 * @param ttlMs   新鲜期：此期间内直接返回缓存
 * @param load    真正的取数函数
 * @param staleMs 可容忍的陈旧上限（含 ttlMs）；超过则同步等待
 */
export async function swr<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  staleMs = ttlMs * 4
): Promise<CacheResult<T>> {
  const now = Date.now();
  const hit = store.get(key);

  if (hit) {
    const age = now - hit.at;
    if (age < ttlMs) {
      return { value: hit.value as T, age };
    }
    if (age < staleMs) {
      // 后台续期：不 await，失败也不影响本次返回（下次请求会再试）
      if (!hit.pending) {
        hit.pending = load()
          .then((value) => {
            hit.at = Date.now();
            hit.value = value;
          })
          .catch(() => undefined)
          .finally(() => {
            hit.pending = null;
          });
      }
      return { value: hit.value as T, age };
    }
  }

  // 未命中或已过陈旧上限：单飞
  const pending = hit?.pending ?? load();
  const entry: Entry = hit ?? { at: 0, value: undefined, pending: null };
  entry.pending = pending as Promise<unknown>;
  store.set(key, entry);
  evictIfNeeded();

  try {
    const value = await pending;
    entry.at = Date.now();
    entry.value = value;
    return { value: value as T, age: 0 };
  } finally {
    entry.pending = null;
  }
}

/** 测试/调试用：清空缓存。 */
export function clearServerCache() {
  store.clear();
}
