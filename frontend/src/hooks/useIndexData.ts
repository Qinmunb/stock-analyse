"use client";

import { useState, useEffect, useCallback } from "react";
import type { IndexQuote } from "@/lib/stockSdk";

interface IndicesResponse {
  indices: IndexQuote[];
  error?: string;
}

export function useIndexData() {
  const [indices, setIndices] = useState<IndexQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/indices", { cache: "no-store" });
      const data = (await res.json()) as IndicesResponse;
      setIndices(data.indices || []);
      setLoading(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "获取指数失败");
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer: ReturnType<typeof setInterval> = setInterval(() => { void refresh(); }, 30000);

    async function tick() {
      try {
        const res = await fetch("/api/indices", { cache: "no-store" });
        const data = (await res.json()) as IndicesResponse;
        if (!cancelled) {
          setIndices(data.indices || []);
          setLoading(false);
          setError(null);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    }

    void tick();
    return () => { cancelled = true; clearInterval(timer); };
  }, [refresh]);

  return { indices, loading, error, refresh };
}
