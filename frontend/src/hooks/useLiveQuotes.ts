"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { marketPhase, pollIntervalFor, type MarketPhase } from "@/lib/market";
import { onPageVisible, pageHidden } from "@/lib/page-visibility";

/**
 * 给「按交易日缓存的筛选产物」叠加实时行情。
 *
 * 背景：盘后扫描产物里的现价/涨跌幅停留在扫描那一刻，盘中打开筛选页会
 * 明显比行情页旧。这里对给定代码批量现取一次腾讯行情，交易时段内按
 * 轮询周期自动刷新（后台标签页跳过、回前台立即补一次），收盘后不轮询。
 *
 * codes 用 join 后的字符串做依赖：调用方经常在 render 里现拼数组，
 * 直接把数组放依赖里会每轮渲染都触发重新拉取。
 */
export interface LiveQuote {
  code: string;
  price: number | null;
  change_pct: number | null;
  /** 腾讯行情时间 YYYYMMDDHHMMSS，原样透传给需要展示「源时间」的地方 */
  time: string | null;
}

export interface LiveQuotesState {
  /** code -> 报价。拿不到行情（停牌/源挂了）的代码不在 map 里，调用方按缺失回退到扫描值 */
  quotes: Map<string, LiveQuote>;
  /** 本次同步的服务端时间（ISO），用于「行情已同步 HH:MM」展示 */
  syncedAt: string;
  /** 至少拿到一只报价 */
  hasData: boolean;
  loading: boolean;
  reload: () => void;
}

export function useLiveQuotes(codes: string[]): LiveQuotesState {
  const [quotes, setQuotes] = useState<Map<string, LiveQuote>>(new Map());
  const [syncedAt, setSyncedAt] = useState("");
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<MarketPhase>(() => marketPhase());
  const aliveRef = useRef(true);
  // 只有代码集变化才触发拉取；用 join 串做稳定依赖
  const key = codes.filter(Boolean).sort().join(",");
  const keyRef = useRef("");

  const load = useCallback(async () => {
    if (!key) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/stock/quotes?codes=${encodeURIComponent(key)}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        quotes?: (LiveQuote & { ok?: boolean })[];
        as_of?: string;
      };
      if (!aliveRef.current) return;
      const next = new Map<string, LiveQuote>();
      for (const q of data.quotes || []) {
        if (q && q.ok !== false && q.code) next.set(q.code, q);
      }
      // 全部失败（行情源整体不可用）时保留旧值，只更新同步时间由成功请求负责
      if (next.size > 0) {
        setQuotes(next);
        setSyncedAt(data.as_of || new Date().toISOString());
      }
    } catch {
      /* 行情抖动：保留上一次的报价，下一轮再试 */
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [key]);

  // 代码集变化：重置并拉一次
  useEffect(() => {
    aliveRef.current = true;
    if (key !== keyRef.current) {
      keyRef.current = key;
      setQuotes(new Map());
      setSyncedAt("");
      if (key) void load();
    }
    return () => {
      aliveRef.current = false;
    };
  }, [key, load]);

  // 交易阶段时钟
  useEffect(() => {
    const t = setInterval(() => setPhase(marketPhase()), 30000);
    return () => clearInterval(t);
  }, []);

  // 交易时段自动轮询；收盘后不轮询（收盘价不会再变）
  useEffect(() => {
    const interval = pollIntervalFor(phase);
    if (!key || interval <= 0) return;
    const timer = setInterval(() => {
      if (!pageHidden() && !loading) void load();
    }, Math.max(interval, 30000));
    return () => clearInterval(timer);
  }, [phase, key, load, loading]);

  // 回前台立即补一次
  useEffect(() => {
    if (!key) return;
    const off = onPageVisible(() => void load());
    return off;
  }, [key, load]);

  return {
    quotes,
    syncedAt,
    hasData: quotes.size > 0,
    loading,
    reload: () => void load(),
  };
}

/** 用实时报价覆盖扫描产物里的现价/涨跌幅；拿不到行情的票原样返回。 */
export function withLivePrice<T extends { code: string; price: number | null; change_pct: number | null }>(
  items: T[],
  quotes: Map<string, LiveQuote>
): T[] {
  if (!quotes.size) return items;
  return items.map((it) => {
    const q = quotes.get(it.code);
    if (!q) return it;
    return { ...it, price: q.price ?? it.price, change_pct: q.change_pct ?? it.change_pct };
  });
}
