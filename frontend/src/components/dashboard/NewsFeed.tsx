"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { NewsFetchResult, NewsAnalysis } from "@/types";
import type { ClusteredNewsItem } from "@/lib/news-cluster";
import { newsItemId } from "@/lib/evidence-link";
import {
  getNewsSnapshot,
  subscribeNewsSnapshot,
  getNewsHighlight,
  subscribeNewsHighlight,
} from "@/lib/news-store";
import NewsCard, { NewsCardSkeleton } from "./NewsCard";
import { RefreshCw, AlertTriangle } from "lucide-react";

const SOURCE_TABS = [
  { key: "all", label: "全部证据" }, { key: "flash_news", label: "东财 7×24" },
  { key: "main_news", label: "A 股要闻" }, { key: "cls_telegraph", label: "财联社" },
  { key: "economic_calendar", label: "经济日历" }, { key: "cctv_news", label: "央视新闻" },
];

// 默认只渲染前 20 条：50 条铺满 2 列会把 02/结论顶到四屏之外。
// 「显示全部」按钮负责放开到当前页签的全部条数。
const DEFAULT_LIMIT = 20;

interface Props { rawNews: NewsFetchResult | null; analysis: NewsAnalysis | null; loading: boolean; phase: string; error: string | null; onRefresh: () => void; }

export default function NewsFeed({ rawNews, analysis, loading, phase, error, onRefresh }: Props) {
  const [activeTab, setActiveTab] = useState("all");
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  // 聚类快照从模块级 store 订阅（useNewsData 发布）：page.tsx 不可改，
  // mergedCount 没法经 props 传进来，store 是唯一不越界的通路。
  const snapshot = useSyncExternalStore(subscribeNewsSnapshot, getNewsSnapshot, getNewsSnapshot);
  const allNews = rawNews
    ? ([...rawNews.flash_news, ...rawNews.main_news, ...rawNews.cls_telegraph, ...rawNews.economic_calendar, ...rawNews.cctv_news] as ClusteredNewsItem[])
    : [];
  const filteredNews: ClusteredNewsItem[] = activeTab === "all" ? allNews : ((rawNews?.[activeTab as keyof NewsFetchResult] as ClusteredNewsItem[]) || []);
  const sorted = [...filteredNews].sort((a, b) => String(b.time).localeCompare(String(a.time)));

  // 当前可见条目的锚点 id 集合；高亮请求指向的条目不在当前页签时切回「全部证据」
  const visibleIdsRef = useRef<Set<string>>(new Set());
  visibleIdsRef.current = new Set(sorted.slice(0, limit).map((item) => newsItemId(item)));
  // 「全部证据」页签下的完整 id 序：用于把渲染窗口放宽到目标条目
  const allIdsRef = useRef<string[]>([]);
  allIdsRef.current = [...allNews].sort((a, b) => String(b.time).localeCompare(String(a.time))).map((item) => newsItemId(item));
  useEffect(
    () =>
      subscribeNewsHighlight(() => {
        const req = getNewsHighlight();
        if (!req || visibleIdsRef.current.has(req.id)) return;
        setActiveTab("all");
        const idx = allIdsRef.current.indexOf(req.id);
        if (idx >= 0) setLimit((cur) => Math.max(cur, idx + 1));
      }),
    []
  );

  if (!rawNews && !loading) return (
    <div className="empty-block" style={{ padding: "44px 24px" }}>
      <p className="empty-copy">还没有今日快照。建立快照后，先看原始证据，再看 AI 归纳。</p>
      <div className="card-actions" style={{ justifyContent: "center" }}>
        <button onClick={onRefresh} className="primary-btn"><RefreshCw className="h-4 w-4" />获取新闻</button>
      </div>
    </div>
  );

  return <section className="panel news-section">
    <div className="panel-header"><div><h2>证据新闻</h2><p>{rawNews ? `${rawNews.sources_succeeded}/${rawNews.sources_attempted} 个来源可用` : "正在连接数据源"}{snapshot.mergedCount > 0 ? ` · 已合并 ${snapshot.mergedCount} 条重复` : ""}</p></div><button className="refresh-btn" onClick={onRefresh} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "spin" : ""}`} />{loading ? (phase === "analyzing" ? "AI 分析中" : "拉取中") : "刷新快照"}</button></div>
    {error && <div className="alert-note" style={{ margin: "16px 24px 0" }}><AlertTriangle /><span>{error}</span></div>}
    {rawNews && <div className="news-tabs">{SOURCE_TABS.map(({ key, label }) => <button key={key} onClick={() => { setActiveTab(key); setLimit(DEFAULT_LIMIT); }} className={`news-tab ${activeTab === key ? "active" : ""}`}>{label}{key !== "all" && <span className="tab-cnt">({(rawNews[key as keyof NewsFetchResult] as ClusteredNewsItem[]).length})</span>}</button>)}</div>}
    {loading && phase === "fetching" ? <div className="news-list">{Array.from({ length: 6 }).map((_, i) => <NewsCardSkeleton key={i} />)}</div> : sorted.length ? <><div className="news-list">{sorted.slice(0, limit).map((item, i) => <NewsCard key={`${newsItemId(item)}-${i}`} item={item} />)}</div>{sorted.length > limit && <div className="news-more"><button type="button" className="ghost-btn" onClick={() => setLimit(sorted.length)}>显示全部 {sorted.length} 条</button></div>}</> : <div className="empty-block"><p className="empty-copy">当前来源没有新闻。</p></div>}
  </section>;
}
