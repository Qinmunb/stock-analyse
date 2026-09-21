"use client";

import { useState, useCallback } from "react";
import { fetchBackend } from "@/lib/api";
import type { ScreenResponse } from "@/types";

export function useScreenData() {
  const [result, setResult] = useState<ScreenResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<string>("");

  const submitQuery = useCallback(async (query: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setPhase("parsing");
    try {
      // 服务端完整执行：NL 解析 -> 新浪行情池扫描 -> 过滤/排序/截断
      const res = await fetchBackend<ScreenResponse>("/api/screen", { query }, 45000);
      setResult(res);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "选股请求失败");
      setPhase("");
    } finally {
      setLoading(false);
    }
  }, []);

  return { result, loading, error, phase, submitQuery };
}
