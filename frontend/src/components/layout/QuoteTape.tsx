"use client";

import { useIndexData } from "@/hooks/useIndexData";

/**
 * 行情跑马灯 —— AURUM 式滚动报价带。
 * 列表渲染两遍以实现无缝循环（CSS 动画位移 -50%）。
 */
export default function QuoteTape() {
  const { indices } = useIndexData();

  if (!indices.length) {
    return (
      <div className="tape">
        <span className="tape-empty">A-SHARE · PRE-MARKET TERMINAL · 行情接入中</span>
      </div>
    );
  }

  const items = indices.map((idx) => {
    const pct = idx.changePercent;
    const isUp = pct !== null && pct > 0;
    const toneClass = pct === null || pct === 0 ? "flat" : isUp ? "up" : "down";
    return (
      <span key={idx.code}>
        <i>{idx.name}</i>
        <b>{idx.price === null ? "—" : idx.price.toFixed(2)}</b>
        <em className={toneClass}>
          {isUp ? "+" : ""}
          {pct === null ? "—" : `${pct.toFixed(2)}%`}
        </em>
      </span>
    );
  });

  return (
    <div className="tape" aria-hidden="true">
      <div className="tape-track">
        {items}
        {items}
      </div>
    </div>
  );
}
