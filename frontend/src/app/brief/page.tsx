"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import { useNewsData } from "@/hooks/useNewsData";
import { useMyWatch } from "@/hooks/useMyWatch";
import { buildMorningBrief } from "@/lib/trading-desk";
import { PHASE_LABEL, shortStamp } from "@/lib/market";
import type { MorningBrief } from "@/lib/trading-desk";

export default function BriefPage() {
  const { overview, loading: marketLoading, refreshing, phase, refresh } = useMarketOverview();
  const { rawNews, analysis, loading: newsLoading, analyzing, fetchAndAnalyze } = useNewsData();
  const { items: watchItems } = useMyWatch();
  const [printed, setPrinted] = useState(false);
  // 日期放到挂载后再算：SSR 预渲染发生在构建/请求时刻，直接 new Date() 会把那天
  // 的日期焊进 HTML，客户端水合时若是新的一天就文本不符 → React #418。
  const [today, setToday] = useState<string>("");
  useEffect(() => {
    setToday(new Date().toLocaleDateString("zh-CN"));
  }, []);

  useEffect(() => {
    if (!printed) return;
    const timer = setTimeout(() => setPrinted(false), 2000);
    return () => clearTimeout(timer);
  }, [printed]);

  const brief: MorningBrief = buildMorningBrief({
    overview,
    analysis,
    news: rawNews,
    watchCount: watchItems.length,
  });

  const busy = marketLoading || newsLoading || analyzing;

  return (
    <div className="page-wrap brief-page">
      <section className="page-head brief-head">
        <div>
          <div className="kicker">Morning Brief · 盘前简报</div>
          <h1>
            开盘前，<em>一页看完</em>。
          </h1>
          <p className="page-sub">
            数据时间 {brief.as_of ? shortStamp(brief.as_of) : "—"} · {PHASE_LABEL[phase]}
          </p>
        </div>
        <div className="brief-actions no-print">
          <button type="button" className="refresh-btn" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={refreshing ? "spin" : ""} />
            刷新行情
          </button>
          <button type="button" className="primary-btn" onClick={fetchAndAnalyze} disabled={busy}>
            <RefreshCw className={busy ? "spin" : ""} />
            {rawNews ? "刷新新闻与研判" : "拉取新闻并研判"}
          </button>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              setPrinted(true);
              window.print();
            }}
          >
            <Printer />
            打印 / 存 PDF
          </button>
          {printed && <span className="brief-saved">已打开打印面板</span>}
        </div>
      </section>

      <section className="brief-sheet">
        <header className="brief-sheet-head">
          <div>
            <div className="brief-brand">覃花顺 · PRE-MARKET DESK</div>
            <div className="brief-date">{today || "—"}</div>
          </div>
          <div className={`brief-stance ${brief.stance.includes("多") ? "up" : brief.stance.includes("空") ? "down" : "flat"}`}>
            {brief.stance}
          </div>
        </header>

        <p className="brief-lede">{brief.headline}</p>

        <div className="brief-metrics">
          {brief.metrics.map((metric) => (
            <div className="brief-metric" key={metric.label}>
              <span>{metric.label}</span>
              <b className={`num ${metric.tone ?? ""}`}>{metric.value}</b>
              {metric.detail && <small>{metric.detail}</small>}
            </div>
          ))}
        </div>

        <div className="brief-columns">
          {brief.sections.map((section) => (
            <section className="brief-block" key={section.key}>
              <h3>{section.title}</h3>
              {section.items.length ? (
                <ul className={section.tone === "warn" ? "warn" : ""}>
                  {section.items.map((item, index) => (
                    <li key={`${section.key}-${index}`}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="brief-empty">{section.empty}</p>
              )}
            </section>
          ))}
        </div>

        <footer className="brief-foot">
          <span>{brief.disclaimer}</span>
          <span>自选 {watchItems.length} 只 · 行情源 {overview?.sources?.filter((s) => s.ok).length ?? 0}/{overview?.sources?.length ?? 0}</span>
        </footer>
      </section>

      <div className="next-strip no-print">
        <Link href="/alerts" className="next-card">
          <span className="next-k">Alerts · 预警</span>
          <b>设置自选预警</b>
          <span>均线破位 · 涨跌幅阈值</span>
        </Link>
        <Link href="/review" className="next-card">
          <span className="next-k">Review · 复盘</span>
          <b>收盘复盘</b>
          <span>自选表现 · 触发记录 · 明日清单</span>
        </Link>
      </div>
    </div>
  );
}
