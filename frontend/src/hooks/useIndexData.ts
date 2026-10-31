"use client";

import { useState, useEffect, useCallback } from "react";
import type { IndexQuote } from "@/types";
import { readSnapshot, writeSnapshot } from "@/lib/api";
import { onPageVisible, pageHidden } from "@/lib/page-visibility";

interface IndicesResponse {
  indices: IndexQuote[];
  error?: string;
}

const SNAP_KEY = "indices";

export function useIndexData() {
  const [indices, setIndices] = useState<IndexQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  const apply = useCallback((data: IndicesResponse, fromSnapshot: boolean) => {
    const next = data.indices || [];
    if (next.length) {
      setIndices(next);
      setStale(fromSnapshot);
      if (!fromSnapshot) writeSnapshot(SNAP_KEY, data);
    } else if (fromSnapshot) {
      setStale(true);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/indices", { cache: "no-store" });
      const data = (await res.json()) as IndicesResponse;
      apply(data, false);
      setLoading(false);
    } catch (e) {
      const snap = readSnapshot<IndicesResponse>(SNAP_KEY);
      if (snap) apply(snap.data, true);
      setError(e instanceof Error ? e.message : "获取指数失败");
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    let cancelled = false;
    // 后台标签页不轮询；回前台由 onPageVisible 立即补一次
    const timer: ReturnType<typeof setInterval> = setInterval(() => {
      if (!pageHidden()) void refresh();
    }, 30000);

    async function tick() {
      try {
        const res = await fetch("/api/indices", { cache: "no-store" });
        const data = (await res.json()) as IndicesResponse;
        if (!cancelled) {
          apply(data, false);
          setLoading(false);
          setError(null);
        }
      } catch {
        if (cancelled) return;
        const snap = readSnapshot<IndicesResponse>(SNAP_KEY);
        if (snap) apply(snap.data, true);
        setLoading(false);
      }
    }

    void tick();
    const offVisible = onPageVisible(() => void refresh());
    return () => {
      cancelled = true;
      clearInterval(timer);
      offVisible();
    };
  }, [refresh, apply]);

  return { indices, loading, error, stale, refresh };
}
