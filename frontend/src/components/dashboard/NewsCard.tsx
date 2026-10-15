"use client";

import { useState } from "react";
import type { NewsItem } from "@/types";

export default function NewsCard({ item }: { item: NewsItem }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <article onClick={() => setExpanded(!expanded)} className="news-item">
      <div className="news-body">
        <div className="news-meta">
          <span className="news-source">{item.source}</span>
          <span>{item.time || "时间未提供"}</span>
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
