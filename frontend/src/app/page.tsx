"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useNewsData } from "@/hooks/useNewsData";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import IndexTicker from "@/components/dashboard/IndexTicker";
import NewsFeed from "@/components/dashboard/NewsFeed";
import GainersLosers from "@/components/dashboard/GainersLosers";
import AiAnalysisPanel from "@/components/dashboard/AiAnalysisPanel";
import MarketBreadth from "@/components/dashboard/MarketBreadth";
import SectorMonitor from "@/components/dashboard/SectorMonitor";
import { PHASE_LABEL, timeOnly } from "@/lib/market";
import { Activity, Clock3, Database, ShieldAlert, Zap } from "lucide-react";

function BackendStatus() {
  const [ok, setOk] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("http://127.0.0.1:8000/api/health")
      .then((r) => setOk(r.ok))
      .catch(() => setOk(false));
  }, []);

  if (ok === null)
    return (
      <span className="status-warn">
        <span className="data-pulse" />检测中
      </span>
    );
  return (
    <span className={ok ? "status-good" : "status-warn"}>
      <span className="data-pulse" />
      {ok ? "服务在线" : "服务未连接"}
    </span>
  );
}

export default function DashboardPage() {
  const { rawNews, analysis, loading, phase, error, fetchAndAnalyze } = useNewsData();
  const { overview, loading: marketLoading, refreshing, phase: marketPhase, refresh } = useMarketOverview();

  const marketAsOf = overview?.as_of || "";
  const sourcesOk = (overview?.sources ?? []).filter((s) => s.ok).length;
  const sourcesTotal = overview?.sources?.length ?? 0;

  return (
    <div className="page-wrap">
      <section className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h1 className="section-title">今天开盘前，先确认什么在驱动市场</h1>
          <p className="section-subtitle">
            新闻、行情、宽度与板块强弱按决策顺序排列，AI 结论都用市场数据做过交叉验证。
          </p>
        </div>
        <div className="text-right text-xs text-ink-soft">
          <Clock3 className="mr-1 inline h-3.5 w-3.5" />
          {PHASE_LABEL[marketPhase]}
          {marketAsOf && <span className="ml-2 num">{timeOnly(marketAsOf)}</span>}
        </div>
      </section>

      <section className="status-strip">
        <div className="status-cell">
          <div className="status-label">系统状态</div>
          <div className="status-value">
            <BackendStatus />
          </div>
          <div className="status-meta">
            {sourcesTotal > 0 ? `行情源 ${sourcesOk}/${sourcesTotal} 可用` : "行情源独立容错"}
          </div>
        </div>
        <div className="status-cell">
          <div className="status-label">研判链路</div>
          <div className="status-value">市场状态 → 板块强弱 → 新闻验证 → 风险确认</div>
          <div className="status-meta">AI 只归纳已抓取的新闻与行情，不做无依据预测</div>
        </div>
        <div className="status-cell">
          <div className="status-label">最后更新</div>
          <div className="status-value num">{rawNews?.fetch_time || "等待拉取"}</div>
          <div className="status-meta">
            {rawNews ? `${rawNews.total_items} 条新闻` : "尚未建立新闻快照"}
            {marketAsOf ? ` · 行情 ${timeOnly(marketAsOf)}` : ""}
          </div>
        </div>
      </section>

      <IndexTicker />

      <section className="mb-5">
        <MarketBreadth
          overview={overview}
          loading={marketLoading}
          refreshing={refreshing}
          phase={marketPhase}
          onRefresh={refresh}
        />
      </section>

      <section className="work-grid">
        <div className="space-y-4">
          <AiAnalysisPanel analysis={analysis} loading={loading} phase={phase} />
          <NewsFeed
            rawNews={rawNews}
            analysis={analysis}
            loading={loading}
            phase={phase}
            error={error}
            onRefresh={fetchAndAnalyze}
          />
        </div>

        <aside className="side-stack">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>风险确认</h2>
                <p>开盘前需要主动核对的事项</p>
              </div>
              <ShieldAlert className="h-5 w-5 text-amber" />
            </div>
            {analysis?.risk_warnings?.length ? (
              <ul className="risk-list">
                {analysis.risk_warnings.slice(0, 5).map((risk, i) => (
                  <li key={i}>
                    <ShieldAlert className="risk-icon h-4 w-4" />
                    {risk}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-5 empty-copy">
                AI 生成后，这里会列出需要核对的风险。不把“暂无风险”误读为“没有风险”。
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>数据源</h2>
                <p>本次快照的可用性</p>
              </div>
              <Database className="h-5 w-5 text-blue" />
            </div>
            {rawNews ? (
              <ul className="source-list">
                {[
                  ["东财 7×24", rawNews.flash_news.length],
                  ["经济日历", rawNews.economic_calendar.length],
                  ["财联社", rawNews.cls_telegraph.length],
                  ["A 股要闻", rawNews.main_news.length],
                  ["央视新闻", rawNews.cctv_news.length],
                ].map(([name, count]) => (
                  <li key={String(name)}>
                    <span>{name}</span>
                    <span className={Number(count) > 0 ? "source-ok" : "source-off"}>
                      {Number(count) > 0 ? `${count} 条` : "无数据"}
                    </span>
                  </li>
                ))}
                {(overview?.sources ?? []).map((s) => (
                  <li key={s.name}>
                    <span>{s.name}</span>
                    <span className={s.ok ? "source-ok" : "source-off"}>{s.ok ? s.detail : "不可用"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-5 empty-copy">等待建立快照</div>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>盘中入口</h2>
                <p>板块监测与个股榜单</p>
              </div>
              <Zap className="h-5 w-5 text-amber" />
            </div>
            <div className="p-5">
              <p className="empty-copy">
                想知道盘中资金正在往哪个方向集中，到独立页面可以看全量板块排行、涨速异动与成分股。
              </p>
              <Link href="/sectors" className="primary-btn mt-4 inline-flex">
                <Activity className="h-4 w-4" />
                打开板块监测
              </Link>
            </div>
          </section>
        </aside>
      </section>

      <section className="mt-5">
        <SectorMonitor limit={12} />
      </section>

      <section className="mt-5">
        <GainersLosers />
      </section>
    </div>
  );
}
