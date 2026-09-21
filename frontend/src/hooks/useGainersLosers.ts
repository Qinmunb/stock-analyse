"use client";

import { useState, useEffect, useCallback } from "react";
import type { StockMover } from "@/lib/stockSdk";

interface RankResponse {
  gainers: StockMover[];
  losers: StockMover[];
  error?: string;
}

export function useGainersLosers() {
  const [gainers, setGainers] = useState<StockMover[]>([]);
  const [losers, setLosers] = useState<StockMover[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/rank", { cache: "no-store" });
      const data = (await res.json()) as RankResponse;
      setGainers(data.gainers || []);
      setLosers(data.losers || []);
    } catch {
      // 静默失败，保留旧数据
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { void refresh(); }, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  return { gainers, losers, loading, refresh };
}
