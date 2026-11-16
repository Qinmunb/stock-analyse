"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MyWatchItem, MyWatchResponse, StockSuggestItem } from "@/types";

// 「我的自选」的前端状态。
//
// 为什么用一个模块级共享 store 而不是每个组件各拉一份：
// 自选可以在三个地方被改（首页卡片、板块页成分股抽屉、自选页），改完其它地方
// 必须立刻跟着变。各自的 useState 做不到这点，页面之间也没有共同的父组件能传
// 回调（Next 的 App Router 里页面是平级的）。所以往上一格：把状态提到模块作用域，
// 订阅者共享同一份数据，任何一处写入都广播。
//
// 用 useSyncExternalStore 而不是 useEffect + setState：
// 后者会在挂载后多触发一轮渲染，而且 React 19 的 lint 规则（react-hooks/
// set-state-in-effect）会直接报错。useSyncExternalStore 是订阅外部 store 的
// 官方姿势，服务端快照单独给一份空态，水合不会有 mismatch。
//
// 只在浏览器端有实例；SSR 时 list 为空，首帧渲染空态，水合后立刻填充。

interface Snapshot {
  items: MyWatchItem[];
  asOf: string;
  error: string | null;
  /** 首屏加载中 */
  loading: boolean;
  /** 正在向服务器写入（加入/删除/排序） */
  pending: boolean;
}

const EMPTY: Snapshot = { items: [], asOf: "", error: null, loading: true, pending: false };

let snap: Snapshot = EMPTY;
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;

function publish(next: Partial<Snapshot>) {
  snap = { ...snap, ...next };
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const getSnapshot = () => snap;
const getServerSnapshot = () => EMPTY;

async function loadQuotes(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/api/watchlist/my", { cache: "no-store" });
      const data = (await res.json()) as MyWatchResponse;
      publish({
        items: data.items || [],
        asOf: data.as_of || "",
        error: data.error ?? null,
        loading: false,
      });
    } catch (e) {
      publish({ loading: false, error: (e as Error).message || "自选读取失败" });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** 写操作后重新取一遍 —— 行情是服务端算的，本地不好臆测。 */
async function mutate(fn: () => Promise<Response>): Promise<{ ok: boolean; error?: string }> {
  publish({ pending: true });
  try {
    const res = await fn();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error || `HTTP ${res.status}` };
    }
    await loadQuotes();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "操作失败" };
  } finally {
    publish({ pending: false });
  }
}

export interface UseMyWatch {
  items: MyWatchItem[];
  asOf: string;
  error: string | null;
  loading: boolean;
  pending: boolean;
  /** 已在自选里则返回该条目，用于「已加入」高亮 */
  find: (code: string) => MyWatchItem | undefined;
  add: (code: string, name?: string) => Promise<{ ok: boolean; error?: string }>;
  remove: (code: string) => Promise<{ ok: boolean; error?: string }>;
  /** 批量移出（自选页「管理」模式） */
  removeMany: (codes: string[]) => Promise<{ ok: boolean; error?: string }>;
  reorder: (codes: string[]) => Promise<{ ok: boolean; error?: string }>;
  reload: () => Promise<void>;
}

export function useMyWatch(autoLoad = true): UseMyWatch {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const startedRef = useRef(false);

  // 首屏自动拉一次。约定只在「还没开始过且本地为空」时发，
  // 多个组件同时挂载也只会打一个请求（loadQuotes 内有 inflight 去重）。
  useEffect(() => {
    if (!autoLoad || startedRef.current) return;
    if (snap.loading === false) return;
    startedRef.current = true;
    void loadQuotes();
  }, [autoLoad]);

  const add = useCallback(async (code: string, name?: string) => {
    return mutate(() =>
      fetch("/api/watchlist/my", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name }),
      })
    );
  }, []);

  const remove = useCallback(async (code: string) => {
    return mutate(() =>
      fetch(`/api/watchlist/my?code=${encodeURIComponent(code)}`, { method: "DELETE" })
    );
  }, []);

  const removeMany = useCallback(async (codes: string[]) => {
    return mutate(() =>
      fetch(`/api/watchlist/my?codes=${encodeURIComponent(codes.join(","))}`, { method: "DELETE" })
    );
  }, []);

  const reorder = useCallback(async (codes: string[]) => {
    return mutate(() =>
      fetch("/api/watchlist/my", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codes }),
      })
    );
  }, []);

  const find = useCallback(
    (code: string) => state.items.find((it) => it.code === code),
    [state.items]
  );

  return {
    items: state.items,
    asOf: state.asOf,
    error: state.error,
    loading: state.loading,
    pending: state.pending,
    find,
    add,
    remove,
    removeMany,
    reorder,
    reload: loadQuotes,
  };
}

/* ---------------- 搜索联想 ---------------- */

interface SearchState {
  query: string;
  items: StockSuggestItem[];
  loading: boolean;
  error: string | null;
}

const SEARCH_EMPTY: SearchState = { query: "", items: [], loading: false, error: null };

/**
 * 输入停止 260ms 后才发请求，避免逐字打字打爆接口。
 *
 * 返回值的 query 字段和入参对不上时（刚清空输入、或防抖还没到），
 * 直接返回「空结果 + loading」的推导值，而不是在 effect 里 setState。
 * 这样清空输入是零延迟的，也不会触发多余的那一轮渲染。
 */
export function useStockSearch(query: string) {
  const [state, setState] = useState<SearchState>(SEARCH_EMPTY);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stock/search?q=${encodeURIComponent(q)}&limit=8`, {
          cache: "no-store",
        });
        const data = (await res.json()) as {
          items?: StockSuggestItem[];
          error?: string | null;
        };
        if (cancelled) return;
        setState({ query: q, items: data.items || [], loading: false, error: data.error ?? null });
      } catch (e) {
        if (cancelled) return;
        setState({ query: q, items: [], loading: false, error: (e as Error).message });
      }
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const q = query.trim();
  if (!q) return { items: [] as StockSuggestItem[], loading: false, error: null as string | null };
  if (state.query !== q) {
    // 新查询还在防抖/请求途中：保留上一批结果会让用户看到错的内容，直接给 loading。
    return { items: [] as StockSuggestItem[], loading: true, error: null as string | null };
  }
  return { items: state.items, loading: state.loading, error: state.error };
}
