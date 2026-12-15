"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBackend } from "@/lib/api";
import { onPageVisible, pageHidden } from "@/lib/page-visibility";
import type { WatchlistResponse, WatchlistStatus } from "@/types";

export function useWatchlist() {
  const [data, setData] = useState<WatchlistResponse | null>(null);
  const [status, setStatus] = useState<WatchlistStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState("");
  const pendingRef = useRef(false);
  const dataRef = useRef<WatchlistResponse | null>(null);
  const statusRef = useRef<WatchlistStatus | null>(null);
  const revisionRef = useRef(0);
  const attemptedDateRef = useRef("");

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async (refresh: boolean) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    revisionRef.current += 1;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchBackend<WatchlistResponse>(
        `/api/watchlist?refresh=${refresh ? "true" : "false"}&mode=auto`,
        undefined,
        200000
      );
      if (!aliveRef.current) return;
      if (res.error || !res.trade_date) throw new Error(res.error || "未收到有效的筛选结果");
      dataRef.current = res;
      setData(res);
      const expectedDate = statusRef.current?.trade_date || res.trade_date;
      const latestDate = expectedDate > res.trade_date ? expectedDate : res.trade_date;
      const nextStatus = {
        screen_mode: res.screen_mode,
        provisional: res.provisional,
        trade_date: latestDate,
        cached: res.trade_date === latestDate,
        generated_at: res.generated_at,
        scan: res.scan,
        stale: res.trade_date !== latestDate,
      };
      statusRef.current = nextStatus;
      setStatus(nextStatus);
      setCheckedAt(new Date().toISOString());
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
      pendingRef.current = false;
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let checking = false;
    const check = async () => {
      if (cancelled || checking || pendingRef.current || pageHidden()) return;
      checking = true;
      const revision = revisionRef.current;
      try {
        const st = await fetchBackend<WatchlistStatus>("/api/watchlist/status?mode=auto", undefined, 35000);
        if (cancelled || revision !== revisionRef.current) return;
        if (!st.trade_date) throw new Error("筛选状态暂不可用");
        statusRef.current = st;
        setStatus(st);
        setCheckedAt(new Date().toISOString());
        const current = dataRef.current;
        if (st.cached && (!current || current.trade_date !== st.trade_date || current.generated_at !== st.generated_at || current.screen_mode !== st.screen_mode)) await load(false);
        else if (st.screen_mode === "intraday" && !st.cached) await load(false);
        else if (!st.cached && (st.stale || !!current && (current.trade_date < st.trade_date || current.screen_mode === "intraday" && st.screen_mode === "close")) && attemptedDateRef.current !== st.screen_mode + ":" + st.trade_date) {
          attemptedDateRef.current = st.screen_mode + ":" + st.trade_date;
          await load(false);
        }
      } catch (failure) {
        if (!cancelled && revision === revisionRef.current) setError(failure instanceof Error ? failure.message : "筛选状态检查失败，请重试");
      } finally {
        checking = false;
      }
    };
    void check();
    const timer = setInterval(() => void check(), 60000);
    const unsubscribe = onPageVisible(() => void check());
    return () => {
      cancelled = true;
      clearInterval(timer);
      unsubscribe();
    };
  }, [load]);

  const scan = useCallback(() => load(true), [load]);
  const reload = useCallback(() => load(false), [load]);

  return { data, status, loading, error, scan, reload, checkedAt };
}
