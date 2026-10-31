"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BoardStock,
  BoardStocksResponse,
  BoardSort,
  BoardType,
  SectorListResponse,
  SectorWatchRow,
} from "@/types";
import { marketPhase, pollIntervalFor, type MarketPhase } from "@/lib/market";
import { readSnapshot, writeSnapshot } from "@/lib/api";
import { onPageVisible, pageHidden } from "@/lib/page-visibility";

interface Snapshot {
  rank: number;
  change: number | null;
}

interface SectorMonitorMeta {
  asOf: string;
  total: number;
  degraded: boolean;
  source: string;
  error: string;
}

const EMPTY_META: SectorMonitorMeta = { asOf: "", total: 0, degraded: false, source: "", error: "" };

// 异动阈值：单次刷新涨速（百分点）或名次跃升
const SURGE_CHANGE_DELTA = 0.3;
const SURGE_RANK_DELTA = 15;

/**
 * 盘中领涨板块监测。
 *
 * 除排行榜本身，还通过相邻两次快照对比得出：
 *   rankDelta   名次变化（正数=上升）
 *   changeDelta 涨速（百分点）
 *   surged      是否异动（涨速或名次明显跃升）
 *   fresh       是否新进入当前榜单前列
 * 这些是「监测」相对「看榜单」的关键增量。
 */
export function useSectorMonitor(options: {
  boardType: BoardType;
  sort: BoardSort;
  limit?: number;
  autoRefresh?: boolean;
}) {
  const { boardType, sort, limit = 30, autoRefresh = true } = options;

  const [rows, setRows] = useState<SectorWatchRow[]>([]);
  const [meta, setMeta] = useState<SectorMonitorMeta>(EMPTY_META);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [phase, setPhase] = useState<MarketPhase>(() => marketPhase());
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [stale, setStale] = useState(false);

  const prevRef = useRef<Map<string, Snapshot>>(new Map());
  const prevTopRef = useRef<Set<string>>(new Set());
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 切换板块类型/排序方式时，旧的排名基准已失效，重置以免出现假的异动
  useEffect(() => {
    prevRef.current = new Map();
    prevTopRef.current = new Set();
    setRows([]);
    setLoading(true);
  }, [boardType, sort]);

  const load = useCallback(
    async (background = false) => {
      if (background) setRefreshing(true);
      try {
        const query = new URLSearchParams({
          board_type: boardType,
          sort,
          limit: String(limit),
        });
        const res = await fetch(`/api/market/sectors?${query.toString()}`, { cache: "no-store" });
        const data = (await res.json()) as SectorListResponse;
        if (!aliveRef.current) return;

        const prev = prevRef.current;
        const prevTop = prevTopRef.current;
        const hasBaseline = prev.size > 0;

        const enriched: SectorWatchRow[] = (data.boards ?? []).map((board) => {
          const before = prev.get(board.code);
          const rankDelta = before ? before.rank - board.rank : 0;
          const changeDelta =
            before && board.change_pct !== null && before.change !== null
              ? Number((board.change_pct - before.change).toFixed(2))
              : 0;
          return {
            ...board,
            rankDelta,
            changeDelta,
            surged: before
              ? changeDelta >= SURGE_CHANGE_DELTA || rankDelta >= SURGE_RANK_DELTA
              : false,
            fresh: hasBaseline && !prevTop.has(board.code),
            displayRank: board.rank,
          };
        });

        prevRef.current = new Map(
          (data.boards ?? []).map((b) => [b.code, { rank: b.rank, change: b.change_pct }])
        );
        prevTopRef.current = new Set((data.boards ?? []).map((b) => b.code));

        setRows(enriched);
        const nextMeta: SectorMonitorMeta = {
          asOf: data.as_of ?? "",
          total: data.total ?? 0,
          degraded: Boolean(data.degraded),
          source: data.source ?? "",
          error: data.error ?? "",
        };
        setMeta(nextMeta);
        setLastUpdated(new Date());
        writeSnapshot(`sectors.${boardType}`, { rows: enriched, meta: nextMeta });
        setStale(false);
      } catch (e) {
        if (!aliveRef.current) return;
        // 实时拉取失败时退到最后一次快照，避免盘中榜单整块空白
        const snap = readSnapshot<{ rows: SectorWatchRow[]; meta: SectorMonitorMeta }>(
          `sectors.${boardType}`
        );
        if (snap) {
          setRows((cur) => (cur.length ? cur : snap.data.rows));
          setMeta((m) => (m.total ? m : snap.data.meta));
          setStale(true);
        }
        setMeta((m) => ({ ...m, error: e instanceof Error ? e.message : "板块数据获取失败" }));
      } finally {
        if (aliveRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [boardType, sort, limit]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // 交易阶段时钟
  useEffect(() => {
    const timer = setInterval(() => setPhase(marketPhase()), 30000);
    return () => clearInterval(timer);
  }, []);

  // 按阶段轮询（可手动暂停；后台标签页跳过）
  useEffect(() => {
    if (!autoRefresh || paused) return;
    const interval = pollIntervalFor(phase);
    if (interval <= 0) return;
    const timer = setInterval(() => {
      if (!pageHidden()) void load(true);
    }, interval);
    return () => clearInterval(timer);
  }, [autoRefresh, paused, phase, load]);

  useEffect(() => onPageVisible(() => void load(true)), [load]);

  const surgedRows = rows.filter((r) => r.surged);
  const freshRows = rows.filter((r) => r.fresh);

  return {
    rows,
    meta,
    loading,
    refreshing,
    paused,
    setPaused,
    phase,
    lastUpdated,
    stale,
    surgedRows,
    freshRows,
    refresh: () => load(true),
  };
}

/** 按需加载某个板块的成分股（点击展开时才请求）。 */
export function useBoardStocks(code: string | null, limit = 12) {
  const [data, setData] = useState<BoardStocksResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!code) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/market/sectors/${encodeURIComponent(code)}/stocks?limit=${limit}`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((d: BoardStocksResponse) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, limit]);

  return { data, loading };
}

/** 便于组件复用的成分股排序（按涨跌幅降序，后端已排好，这里只做兜底）。 */
export function sortStocksByChange(stocks: BoardStock[]): BoardStock[] {
  return [...stocks].sort((a, b) => (b.change_pct ?? -Infinity) - (a.change_pct ?? -Infinity));
}
