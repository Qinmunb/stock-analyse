"use client";

import { useState, useCallback } from "react";
import { fetchBackend } from "@/lib/api";
import type { NewsFetchResult, NewsAnalysis } from "@/types";

type FetchPhase = "idle" | "fetching" | "analyzing" | "done";

export function useNewsData() {
  const [rawNews, setRawNews] = useState<NewsFetchResult | null>(null);
  const [analysis, setAnalysis] = useState<NewsAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<FetchPhase>("idle");
  const [error, setError] = useState<string | null>(null);

  const fetchAndAnalyze = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPhase("fetching");

    try {
      // Step 1: 拉取新闻
      let news: NewsFetchResult;
      try {
        news = await fetchBackend<NewsFetchResult>("/api/news/fetch", {}, 90000);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        if (msg.includes("abort") || msg.includes("AbortError")) {
          throw new Error("新闻请求超时 (90s)，请检查后端是否正常运行");
        }
        if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
          throw new Error("无法连接后端服务 (localhost:8000)，请检查是否已启动");
        }
        throw e;
      }
      setRawNews(news);

      if (news.total_items === 0) {
        setError("今日暂无新闻数据，请稍后再试");
        setPhase("done");
        setLoading(false);
        return;
      }

      // Step 2: 综合分析（后端会把实时行情一并纳入并做交叉验证）
      // 模型输出很长（含推理约 1.2 万 token），实测耗时 60~150 秒，故给到 300 秒。
      setPhase("analyzing");
      try {
        const result = await fetchBackend<NewsAnalysis>(
          "/api/news/analyze",
          { raw_news: news },
          300000
        );
        setAnalysis(result);
        if (result.provider_error) {
          setError(`AI 模型不可用，已切换本地证据分析：${result.provider_error}`);
        }
      } catch (e) {
        console.error("AI analysis failed, showing raw news", e);
        // AI 失败不影响原始新闻与板块监测展示
        setError("AI 综合分析失败，已保留原始新闻与行情数据");
      }
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "新闻获取失败");
      setPhase("done");
    } finally {
      setLoading(false);
    }
  }, []);

  return { rawNews, analysis, loading, phase, error, fetchAndAnalyze };
}
