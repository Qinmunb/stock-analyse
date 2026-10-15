"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBackend } from "@/lib/api";
import type { WatchlistResponse, WatchlistStatus } from "@/types";

/**
 * 盘后自选扫描。
 *
 * 首屏只探测缓存状态（快），扫描本身要跑全市场，动辄几十秒到一两分钟，
 * 因此默认不自动触发，由用户点「扫描全市场」；若后端当日已有产物则直接上屏。
 */
export function useWatchlist() {
  const [data, setData] = useState<WatchlistResponse | null>(null);
  const [status, setStatus] = useState<WatchlistStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchBackend<WatchlistResponse>(
        `/api/watchlist?refresh=${refresh ? "true" : "false"}`,
        undefined,
        200000
      );
      if (!aliveRef.current) return;
      setData(res);
      if (res.error) setError(res.error);
    } catch (e) {
      if (!aliveRef.current) return;
      const msg = e instanceof Error ? e.message : "";
      if (msg.includes("abort") || msg.includes("AbortError")) {
        setError("扫描超时，请稍后重试或先在盘后手动跑一次");
      } else if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
        setError("数据服务暂时不可用，请稍后重试");
      } else {
        setError(msg || "自选扫描失败");
      }
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  /** 首屏：探测缓存，有当日产物就直接上屏。 */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const st = await fetchBackend<WatchlistStatus>("/api/watchlist/status", undefined, 10000);
        if (cancelled) return;
        setStatus(st);
        if (st.cached) await load(false);
      } catch {
        /* 探测失败就等用户点击 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const scan = useCallback(() => load(true), [load]);
  const reload = useCallback(() => load(false), [load]);

  return { data, status, loading, error, scan, reload };
}
