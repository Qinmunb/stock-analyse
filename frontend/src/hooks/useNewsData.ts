"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { fetchBackend } from "@/lib/api";
import { allNewsItems, clusterFetchResult } from "@/lib/news-cluster";
import { publishNewsSnapshot } from "@/lib/news-store";
import type { NewsFetchResult, NewsAnalysis } from "@/types";

/** idle → fetching(拉新闻) → ready(新闻已上屏) → analyzing(AI) → done */
export type FetchPhase = "idle" | "fetching" | "ready" | "analyzing" | "done";

interface CachedState {
  cached: boolean;
  fetch_time: string;
  total_items: number;
}

interface CachedAnalysis {
  cached: boolean;
  analysis: NewsAnalysis | null;
}

/**
 * 新闻与 AI 研判拆成两条独立流水线。
 *
 * 旧实现把「拉新闻」和「AI 分析」串成一个 await：用户点一次要等
 * 拉取 + 最长 300 秒的模型推理，期间整页只有一个骨架屏。
 * 现在新闻先落地并立刻上屏（通常十几秒），AI 研判随后异步补上，
 * 用户可以一边读新闻一边等结论。
 */
export function useNewsData() {
  const [rawNews, setRawNews] = useState<NewsFetchResult | null>(null);
  const [analysis, setAnalysis] = useState<NewsAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [phase, setPhase] = useState<FetchPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 本次快照里被聚类吸收掉的重复条数，供界面显示「已合并 N 条重复」 */
  const [mergedCount, setMergedCount] = useState(0);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  /**
   * 上屏前统一做跨源去重聚类（约 42 条里同一事件常被 2~3 个源重复转发），
   * 并把聚类后的摊平列表发布到模块级 store——AiAnalysisPanel 的证据 chip
   * 与 NewsFeed 的合并计数都从那里读，page.tsx 不需要为此传新 props。
   */
  const applyClustered = useCallback((news: NewsFetchResult): NewsFetchResult => {
    const { news: clustered, merged_count } = clusterFetchResult(news);
    setRawNews(clustered);
    setMergedCount(merged_count);
    publishNewsSnapshot({ items: allNewsItems(clustered), mergedCount: merged_count });
    return clustered;
  }, []);

  /** 只拉新闻，落地即返回。 */
  const loadNews = useCallback(async (): Promise<NewsFetchResult | null> => {
    setLoading(true);
    setError(null);
    setNotice(null);
    setPhase("fetching");
    try {
      const fetched = await fetchBackend<NewsFetchResult>("/api/news/fetch", {}, 60000);
      if (!aliveRef.current) return null;
      const news = applyClustered(fetched);
      if (news.total_items === 0) {
        setError("今日暂无新闻数据，请稍后再试");
        setPhase("done");
        return null;
      }
      setPhase("ready");
      return news;
    } catch (e) {
      if (!aliveRef.current) return null;
      const msg = e instanceof Error ? e.message : "";
      if (msg.includes("abort") || msg.includes("AbortError")) {
        setError("新闻请求超时，请检查后端是否正常运行");
      } else if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
        setError("数据服务暂时不可用，请稍后重试");
      } else {
        setError(msg || "新闻获取失败");
      }
      setPhase("done");
      return null;
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [applyClustered]);

  /** 只跑 AI 研判；失败不影响已上屏的新闻。*/
  const runAnalysis = useCallback(
    async (news: NewsFetchResult, force = false) => {
      setAnalyzing(true);
      setPhase("analyzing");
      try {
        const result = await fetchBackend<NewsAnalysis>(
          "/api/news/analyze",
          { raw_news: news, force },
          300000
        );
        if (!aliveRef.current) return;
        setAnalysis(result);
        if (result.provider_error) {
          setNotice(`AI 模型不可用，已切换本地证据分析：${result.provider_error}`);
        }
      } catch (e) {
        console.error("AI analysis failed, showing raw news", e);
        if (aliveRef.current) setNotice("AI 综合分析失败，已保留原始新闻与行情数据");
      } finally {
        if (aliveRef.current) {
          setAnalyzing(false);
          setPhase("done");
        }
      }
    },
    []
  );

  /** 完整流程：拉新闻 → 立刻上屏 → 后台跑 AI。 */
  const fetchAndAnalyze = useCallback(async () => {
    const news = await loadNews();
    // 用户主动点按钮 = 明确要新结论，绕过后端缓存重跑模型。
    if (news) await runAnalysis(news, true);
  }, [loadNews, runAnalysis]);

  /**
   * 首屏自动上屏：后端已有当日快照就直接显示，省掉一次手动点击。
   *
   * 顺带把 AI 研判也补上——先探缓存，命中就直接渲染结论；
   * 没命中且新闻已就位时后台补跑一次，用户不用为了看结论去点按钮。
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const state = await fetchBackend<CachedState>("/api/news/cached", undefined, 8000);
        if (cancelled || !state?.cached) return;
        const fetched = await fetchBackend<NewsFetchResult>("/api/news/fetch", {}, 30000);
        if (cancelled || fetched.total_items === 0) return;
        // 缓存路径与拉取路径走同一套聚类，保证两条流水线上屏口径一致
        const news = applyClustered(fetched);
        setPhase("ready");

        const cached = await fetchBackend<CachedAnalysis>("/api/news/analysis", undefined, 8000);
        if (cancelled) return;
        if (cached?.cached && cached.analysis) {
          setAnalysis(cached.analysis);
          setPhase("done");
          return;
        }
        // 没有缓存结论：后台补跑，页面其余部分照常可读。
        void runAnalysis(news);
      } catch {
        /* 缓存探测失败就安静地等用户点击 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [runAnalysis, applyClustered]);

  return {
    rawNews,
    analysis,
    loading,
    analyzing,
    phase,
    error,
    notice,
    mergedCount,
    fetchAndAnalyze,
    loadNews,
    runAnalysis,
  };
}
