"use client";

import { useState } from "react";
import type { NewsFetchResult, NewsAnalysis, NewsItem } from "@/types";
import NewsCard, { NewsCardSkeleton } from "./NewsCard";
import { RefreshCw } from "lucide-react";

const SOURCE_TABS = [
  { key: "all", label: "全部证据" }, { key: "flash_news", label: "东财 7×24" },
  { key: "main_news", label: "A 股要闻" }, { key: "cls_telegraph", label: "财联社" },
  { key: "economic_calendar", label: "经济日历" }, { key: "cctv_news", label: "央视新闻" },
];

interface Props { rawNews: NewsFetchResult | null; analysis: NewsAnalysis | null; loading: boolean; phase: string; error: string | null; onRefresh: () => void; }

export default function NewsFeed({ rawNews, analysis, loading, phase, error, onRefresh }: Props) {
  const [activeTab, setActiveTab] = useState("all");
  const allNews = rawNews ? [...rawNews.flash_news, ...rawNews.main_news, ...rawNews.cls_telegraph, ...rawNews.economic_calendar, ...rawNews.cctv_news] : [];
  const filteredNews: NewsItem[] = activeTab === "all" ? allNews : (rawNews?.[activeTab as keyof NewsFetchResult] as NewsItem[]) || [];
  const sorted = [...filteredNews].sort((a, b) => String(b.time).localeCompare(String(a.time)));

  if (!rawNews && !loading) return <section className="panel p-8 text-center"><p className="empty-copy">还没有今日快照。建立快照后，先看原始证据，再看 AI 归纳。</p><button onClick={onRefresh} className="primary-btn mt-5"><RefreshCw className="h-4 w-4" />获取新闻</button></section>;

  return <section className="panel news-section">
    <div className="panel-header"><div><h2>证据新闻</h2><p>{rawNews ? `${rawNews.sources_succeeded}/${rawNews.sources_attempted} 个来源可用 · ${analysis ? "AI 已完成归纳 · " : ""}点击条目展开摘要` : "正在连接数据源"}</p></div><button className="refresh-btn" onClick={onRefresh} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{loading ? (phase === "analyzing" ? "AI 分析中" : "拉取中") : "刷新快照"}</button></div>
    {error && <div className="m-4 border border-down/30 bg-down-soft p-3 text-sm text-down">{error}</div>}
    {rawNews && <div className="news-tabs">{SOURCE_TABS.map(({ key, label }) => <button key={key} onClick={() => setActiveTab(key)} className={`news-tab ${activeTab === key ? "active" : ""}`}>{label}{key !== "all" && <span className="ml-1 opacity-60">({(rawNews[key as keyof NewsFetchResult] as NewsItem[]).length})</span>}</button>)}</div>}
    {loading && phase === "fetching" ? <div className="news-list">{Array.from({ length: 6 }).map((_, i) => <NewsCardSkeleton key={i} />)}</div> : sorted.length ? <div className="news-list">{sorted.slice(0, 50).map((item, i) => <NewsCard key={`${item.source}-${i}`} item={item} />)}</div> : <div className="p-8 text-center empty-copy">当前来源没有新闻。</div>}
  </section>;
}
