"use client";

import { useState } from "react";
import type { NewsItem } from "@/types";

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

export default function NewsCard({ item }: { item: NewsItem }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <article onClick={() => setExpanded(!expanded)} className="news-item">
      <div className="news-body">
        <div className="news-meta">
          <span className="news-source">{item.source}</span>
          <span className="news-time">{stampOf(item.time)}</span>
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
