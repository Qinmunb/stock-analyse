"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MarketOverview } from "@/types";
import { marketPhase, pollIntervalFor, type MarketPhase } from "@/lib/market";
import { readSnapshot, writeSnapshot } from "@/lib/api";
import { onPageVisible, pageHidden } from "@/lib/page-visibility";

const SNAP_KEY = "market.overview";

/**
 * 盘中市场总览：指数、市场宽度、情绪温度、板块摘要、涨跌榜。
 *
 * 轮询节奏跟随交易时段（交易中 15s / 集合竞价 30s / 午休 60s / 收盘周末不轮询），
 * 因此盘后打开页面不会无谓地持续打后端。
 */
export function useMarketOverview(options: { autoRefresh?: boolean } = {}) {
  const { autoRefresh = true } = options;

  const [overview, setOverview] = useState<MarketOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<MarketPhase>(() => marketPhase());
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [stale, setStale] = useState(false);
  const [snapshotAt, setSnapshotAt] = useState<string | null>(null);

  // 避免 setState 落在已卸载组件上
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true);
    try {
      const res = await fetch("/api/market/overview?include_breadth=true", { cache: "no-store" });
      const data = (await res.json()) as MarketOverview;
      if (!aliveRef.current) return;
      writeSnapshot(SNAP_KEY, data);
      setOverview(data);
      setUpdatedAt(new Date());
      setStale(false);
      setSnapshotAt(null);
      setError(
        data.error
          ? `市场数据不完整：${data.error}`
          : data.indices.length === 0
            ? "行情数据源暂不可用"
            : null
      );
    } catch (e) {
      if (!aliveRef.current) return;
      // 拉不到实时值时退到最后一次成功快照，界面不空、但明确标 stale
      const snap = readSnapshot<MarketOverview>(SNAP_KEY);
      if (snap) {
        setOverview((cur) => cur ?? snap.data);
        setStale(true);
        setSnapshotAt(snap.saved_at);
      }
      setError(e instanceof Error ? e.message : "市场数据获取失败");
    } finally {
      if (aliveRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // 交易阶段时钟：每 30 秒重新判定一次阶段
  useEffect(() => {
    const timer = setInterval(() => setPhase(marketPhase()), 30000);
    return () => clearInterval(timer);
  }, []);

  // 首屏加载
  useEffect(() => {
    void load(false);
  }, [load]);

  // 按阶段轮询（后台标签页跳过，回前台由下面的 effect 补一次）
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = pollIntervalFor(phase);
    if (interval <= 0) return;
    const timer = setInterval(() => {
      if (!pageHidden()) void load(true);
    }, interval);
    return () => clearInterval(timer);
  }, [autoRefresh, phase, load]);

  useEffect(() => onPageVisible(() => void load(true)), [load]);

  return { overview, loading, refreshing, error, phase, updatedAt, stale, snapshotAt, refresh: () => load(true) };
}
