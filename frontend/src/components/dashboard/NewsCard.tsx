"use client";

import { useEffect, useRef, useState } from "react";
import type { ClusteredNewsItem } from "@/lib/news-cluster";
import { newsItemId } from "@/lib/evidence-link";
import {
  getNewsHighlight,
  subscribeNewsHighlight,
  HIGHLIGHT_FRESH_MS,
} from "@/lib/news-store";

/**
 * 新闻时间戳显示。
 * 后端各源格式不一：东财/财联社是 "2026-10-15 23:06:44"，
 * 央视只有日期（已补成 "2026-10-15 00:00:00"），A股要闻没有时间。
 * 统一收窄成 "MM-DD HH:MM"，只有日期时显示 "MM-DD"，完全没有则显示 "—"。
 */
function stampOf(stamp: string | null | undefined): string {
  if (!stamp) return "—";
  const full = stamp.match(/^\d{4}-(\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (full) {
    // 00:00 是「只有日期」的占位值，不显示无意义的时间
    return full[2] === "00:00" ? full[1] : `${full[1]} ${full[2]}`;
  }
  const dayOnly = stamp.match(/^\d{4}-(\d{2}-\d{2})/);
  return dayOnly ? dayOnly[1] : stamp;
}

/** 高亮持续时长：背景淡入后停留，再由 transition 淡出（合计约 1.6s 可见） */
const HIGHLIGHT_MS = 1600;

export default function NewsCard({ item }: { item: ClusteredNewsItem }) {
  const [expanded, setExpanded] = useState(false);
  const [highlighted, setHighlighted] = useState(false);
  const ref = useRef<HTMLElement | null>(null);
  // DOM 锚点 id：AiAnalysisPanel 的证据 chip 点击后按 "news-<id>" 定位到这张卡
  const id = newsItemId(item);
  // 聚类合并后来源可能多于一个，全部亮出来才符合「结论能与来源对应」的原则
  const sources = item.sources?.length ? item.sources : [item.source];

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const apply = () => {
      const req = getNewsHighlight();
      if (!req || req.id !== id) return;
      // 卡片可能因页签切换而重挂载，挂载时要能补接最近一次请求；
      // 过期请求（用户后来自己切页签）不再触发，避免无端滚动。
      if (Date.now() - req.at > HIGHLIGHT_FRESH_MS) return;
      setHighlighted(true);
      ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      timer = setTimeout(() => setHighlighted(false), HIGHLIGHT_MS);
    };
    apply();
    const unsubscribe = subscribeNewsHighlight(apply);
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  return (
    <article
      id={`news-${id}`}
      ref={ref}
      onClick={() => setExpanded(!expanded)}
      className="news-item"
      style={{
        // 高亮用组件内联 style 的过渡实现（硬约束：不新增 globals.css 类）
        transition: "background-color 0.5s ease",
        backgroundColor: highlighted ? "rgba(var(--accent-rgb), .22)" : "transparent",
      }}
    >
      <div className="news-body">
        <div className="news-meta">
          <span className="news-source">{sources.join(" / ")}</span>
          <span className="news-time">
            {sources.length > 1 ? `已合并 ${sources.length} 源 · ` : ""}
            {stampOf(item.time)}
          </span>
        </div>
        <h3 className="news-title">{item.title}</h3>
        <p className={`news-content ${expanded ? "" : "line-clamp-2"}`}>
          {item.content || item.title}
        </p>
        <span className="news-impact">{expanded ? "收起内容" : "展开原文摘要"}</span>
      </div>
    </article>
  );
}

export function NewsCardSkeleton() {
  return (
    <div className="news-item">
      <div className="news-body">
        <div className="skeleton h-3 w-20" />
        <div className="skeleton mt-3 h-4 w-full" />
        <div className="skeleton mt-2 h-3 w-3/4" />
      </div>
    </div>
  );
}
