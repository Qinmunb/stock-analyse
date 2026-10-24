"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Loader2, Minus, Plus, Search, X } from "lucide-react";
import { useMyWatch } from "@/hooks/useMyWatch";
import { fmtAmount, fmtPct, fmtPrice, tone } from "@/lib/market";
import type {
  MyWatchItem,
  StockSuggestItem,
  UniverseResponse,
  UniverseSort,
  UniverseStock,
} from "@/types";

// 全市场选股器。
//
// 解决的是「想加一只票，但不知道它叫什么/在哪」的问题：
// 之前只有搜索框，必须记得名字或代码。这里改成「从全市场清单里翻」——
// 按涨幅、成交额、换手率排序，或者输代码/名称过滤，点一下就加。
//
// 和 WatchSearch 的分工：
// - WatchSearch 走东财 suggest，支持拼音首字母（gzmt），适合「我知道我要哪只」；
// - 这里走新浪全量清单，适合「我想看看今天谁在涨，挑几只关注」。
// 两个入口都在，用户按自己当时的状态选。
//
// 数据侧：/api/stocks/universe 服务端拉了 5500+ 只并做缓存，
// 手机上只取当前页 60 条，滚动到底再取下一页。

const SORTS: { key: UniverseSort; label: string }[] = [
  { key: "change", label: "涨幅" },
  { key: "change_asc", label: "跌幅" },
  { key: "amount", label: "成交额" },
  { key: "turnover", label: "换手" },
];

const PAGE = 60;

interface Props {
  /** 面板关闭回调 */
  onClose: () => void;
}

export default function StockPicker({ onClose }: Props) {
  const { items: mine, add, remove, pending, find } = useMyWatch();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<UniverseSort>("change");
  const [rows, setRows] = useState<UniverseStock[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);
  const reqRef = useRef(0);
  // 拼音搜索命中的代码集合。存 {query, codes} 而不是裸 codes：
  // 输入变化时旧结果必须立刻失效，这样"清空输入"是零延迟的推导，
  // 不需要在 effect 里同步 setState（那会多触发一轮渲染）。
  const [sug, setSug] = useState<{ query: string; codes: string[] | null }>({
    query: "",
    codes: null,
  });

  const trimmed = query.trim();
  const pinCodes = sug.query === trimmed && trimmed ? sug.codes : null;
  // 用字符串做依赖键：pinCodes 每次渲染都是新数组，直接进 deps 会无限重取。
  const pinKey = pinCodes ? pinCodes.join(",") : "";

  const fetchPage = useCallback(
    async (nextOffset: number, replace: boolean, codes: string[] | null) => {
      const token = ++reqRef.current;
      if (replace) setLoading(true);
      else setLoadingMore(true);

      try {
        const params = new URLSearchParams({
          sort,
          limit: String(PAGE),
          offset: String(nextOffset),
        });
        if (codes && codes.length > 0) {
          params.set("codes", codes.join(","));
        } else if (query.trim()) {
          params.set("q", query.trim());
        }

        const res = await fetch(`/api/stocks/universe?${params.toString()}`, { cache: "no-store" });
        const data = (await res.json()) as UniverseResponse;
        if (token !== reqRef.current) return; // 期间又发了新请求，丢弃这次结果

        setErr(data.error ?? null);
        setTotal(data.total);
        setHasMore(data.has_more);
        offsetRef.current = nextOffset + data.items.length;
        setRows((prev) => (replace ? data.items : [...prev, ...data.items]));
      } catch (e) {
        if (token === reqRef.current) setErr((e as Error).message || "全市场清单取不到");
      } finally {
        if (token === reqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [sort, query]
  );

  /**
   * 搜索一律先问一次东财 suggest：
   * - 它支持拼音首字母（gzmt / gzmt 这种），而新浪全量清单里没有拼音字段；
   * - 代码和汉字它也能命中，所以不必先判断查询类型再分流。
   * 拿到代码后回 /api/stocks/universe?codes=… 取行情，字段与主列表一致。
   * 东财挂了就不设 pinCodes，退回服务端按 q 做代码/汉字过滤。
   */
  useEffect(() => {
    if (!trimmed) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stock/search?q=${encodeURIComponent(trimmed)}&limit=20`, {
          cache: "no-store",
        });
        const data = (await res.json()) as { items?: StockSuggestItem[] };
        if (cancelled) return;
        const codes = (data.items || []).map((i) => i.code).filter(Boolean);
        setSug({ query: trimmed, codes: codes.length > 0 ? codes : null });
      } catch {
        if (!cancelled) setSug({ query: trimmed, codes: null });
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed]);

  // 排序/搜索变化时重取第一页（搜索有 300ms 去抖，避免逐字打爆服务端）。
  // 依赖里放 pinKey 而不是 pinCodes：pinCodes 每次渲染都是新数组，
  // 直接进 deps 会变成无限重取。
  useEffect(() => {
    const codes = pinKey ? pinKey.split(",") : null;
    const t = setTimeout(() => void fetchPage(0, true, codes), trimmed ? 300 : 0);
    return () => clearTimeout(t);
  }, [fetchPage, trimmed, sort, pinKey]);

  // 滚到底自动取下一页。拼音命中是有限集合，一次就取完，不再续页。
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || pinKey) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loading && !loadingMore) {
          void fetchPage(offsetRef.current, false, null);
        }
      },
      { rootMargin: "240px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, loadingMore, fetchPage, pinKey]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);

  async function toggle(row: UniverseStock) {
    if (pending) return;
    const owned = Boolean(find(row.code));
    if (owned) {
      await remove(row.code);
      setFlash(`已移出：${row.name}`);
    } else {
      const res = await add(row.code, row.name);
      setFlash(res.ok ? `已加入：${row.name}` : res.error || "加入失败");
    }
  }

  const ownedCodes = new Set(mine.map((m: MyWatchItem) => m.code));

  return (
    <section className="picker" aria-label="从全市场选股">
      <header className="picker-head">
        <div className="picker-title">
          <span className="picker-kicker">全市场 · {total.toLocaleString()} 只</span>
          <h3>
            挑几只<em>加入自选</em>
          </h3>
        </div>
        <button type="button" className="picker-close" onClick={onClose} aria-label="关闭选股器">
          <X />
        </button>
      </header>

      <div className="picker-bar">
        <div className="picker-search">
          <Search className="picker-search-icon" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="代码 / 名称 / 拼音"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="按代码、名称或拼音过滤全市场"
          />
          {query && (
            <button
              type="button"
              className="picker-search-x"
              onClick={() => setQuery("")}
              aria-label="清空"
            >
              <X />
            </button>
          )}
        </div>
      </div>

      {/* 搜索时排序没有意义（结果是有限集合），把它隐掉省一行高度 */}
      {!query.trim() && (
        <div className="picker-sorts" role="tablist" aria-label="排序方式">
          {SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={sort === s.key}
              className={`picker-sort ${sort === s.key ? "active" : ""}`}
              onClick={() => setSort(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      {flash && <div className="picker-flash">{flash}</div>}

      {err && <div className="picker-err">{err}</div>}

      {loading && rows.length === 0 && (
        <div className="picker-skeleton">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="picker-skeleton-row" />
          ))}
        </div>
      )}

      {!loading && rows.length === 0 && !err && (
        <p className="picker-empty">
          {query.trim() ? `没有匹配「${query.trim()}」的股票` : "全市场清单暂时为空，稍后再试"}
        </p>
      )}

      <ul className="picker-list">
        {rows.map((r) => {
          const owned = ownedCodes.has(r.code);
          return (
            <li key={r.code}>
              <button
                type="button"
                className={`picker-row ${owned ? "owned" : ""}`}
                onClick={() => void toggle(r)}
                disabled={pending}
                aria-pressed={owned}
                aria-label={owned ? `把 ${r.name} 移出自选` : `把 ${r.name} 加入自选`}
              >
                <span className="picker-row-id">
                  <b>{r.name}</b>
                  <small>{r.code}</small>
                </span>
                <span className="picker-row-price num">{fmtPrice(r.price)}</span>
                <span className={`picker-row-pct num ${tone(r.change_pct)}`}>
                  {fmtPct(r.change_pct)}
                </span>
                <span className="picker-row-amount num">{fmtAmount(r.amount)}</span>
                <span className={`picker-row-act ${owned ? "on" : ""}`} aria-hidden="true">
                  {owned ? <Check /> : <Plus />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div ref={sentinelRef} className="picker-sentinel" />

      {loadingMore && (
        <div className="picker-more">
          <Loader2 className="mw-spin" />
          正在取更多…
        </div>
      )}
      {!hasMore && rows.length > 0 && (
        <div className="picker-more done">
          <Minus />
          已经到底（{total.toLocaleString()} 只）
        </div>
      )}
    </section>
  );
}
