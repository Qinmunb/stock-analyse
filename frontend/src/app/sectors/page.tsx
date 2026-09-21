"use client";

import { ArrowDownRight, ArrowUpRight, RefreshCw, Target, Wallet } from "lucide-react";
import SectorMonitor from "@/components/dashboard/SectorMonitor";
import MarketBreadth from "@/components/dashboard/MarketBreadth";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import { PHASE_LABEL, fmtAmount, fmtInflow, fmtPct, timeOnly, tone } from "@/lib/market";
import type { SectorBoard } from "@/types";

function IndexStrip({ indices }: { indices: { code: string; name: string; price: number; change_pct: number; amount: number | null }[] }) {
  if (indices.length === 0) return null;
  return (
    <div className="index-strip">
      {indices.map((idx) => (
        <div className="index-strip-cell" key={idx.code}>
          <div className="index-name">{idx.name}</div>
          <div className={`index-price num ${tone(idx.change_pct)}`}>{idx.price.toFixed(2)}</div>
          <div className={`index-change num ${tone(idx.change_pct)}`}>{fmtPct(idx.change_pct)}</div>
          <div className="index-amount num">{idx.amount ? fmtAmount(idx.amount) : "—"}</div>
        </div>
      ))}
    </div>
  );
}

function FlowBoard({
  title,
  icon,
  boards,
  emptyText,
}: {
  title: string;
  icon: React.ReactNode;
  boards: SectorBoard[];
  emptyText: string;
}) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>主力资金（超大单 + 大单）净额</p>
        </div>
        {icon}
      </div>
      {boards.length === 0 ? (
        <div className="p-5 empty-copy">{emptyText}</div>
      ) : (
        <ul className="flow-list">
          {boards.map((b) => (
            <li key={b.code}>
              <span className="flow-name">{b.name}</span>
              <span className={`num ${tone(b.change_pct)}`}>{fmtPct(b.change_pct)}</span>
              <span className={`num ${tone(b.main_inflow)} flow-amount`}>{fmtInflow(b.main_inflow)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function SectorsPage() {
  const { overview, loading, refreshing, phase, refresh } = useMarketOverview();

  return (
    <div className="page-wrap">
      <section className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h1 className="section-title">盘中板块监测</h1>
          <p className="section-subtitle">
            实时跟踪涨幅与主力资金最强的板块，标出新晋与涨速异动，可展开查看成分股。
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className={`phase-chip ${phase === "trading" ? "live" : ""}`}>{PHASE_LABEL[phase]}</span>
          {overview?.as_of && <span className="text-xs text-ink-soft num">数据 {timeOnly(overview.as_of)}</span>}
          <button type="button" className="refresh-btn" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "spin" : ""}`} />
            刷新
          </button>
        </div>
      </section>

      <IndexStrip indices={overview?.indices ?? []} />

      <section className="sector-layout">
        <div className="sector-main">
          <SectorMonitor limit={30} />
        </div>

        <aside className="side-stack">
          <FlowBoard
            title="主力净流入居前"
            icon={<ArrowUpRight className="h-5 w-5 text-up" />}
            boards={overview?.top_inflow_boards ?? []}
            emptyText="暂无主力资金数据（数据源可能已降级）。"
          />
          <FlowBoard
            title="主力净流出居前"
            icon={<ArrowDownRight className="h-5 w-5 text-down" />}
            boards={overview?.top_outflow_boards ?? []}
            emptyText="暂无主力资金数据。"
          />
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>概念板块领先</h2>
                <p>题材活跃度（概念口径）</p>
              </div>
              <Target className="h-5 w-5 text-blue" />
            </div>
            {(overview?.top_concept_boards ?? []).length === 0 ? (
              <div className="p-5 empty-copy">暂无概念板块数据。</div>
            ) : (
              <ul className="flow-list">
                {(overview?.top_concept_boards ?? []).map((b) => (
                  <li key={b.code}>
                    <span className="flow-name">{b.name}</span>
                    <span className={`num ${tone(b.change_pct)}`}>{fmtPct(b.change_pct)}</span>
                    <span className="flow-amount muted">{b.leader_name || "—"}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <FlowBoard
            title="领跌行业板块"
            icon={<Wallet className="h-5 w-5 text-ink-faint" />}
            boards={overview?.bottom_industry_boards ?? []}
            emptyText="暂无数据。"
          />
        </aside>
      </section>

      <section className="mt-5">
        <MarketBreadth
          overview={overview}
          loading={loading}
          refreshing={refreshing}
          phase={phase}
          onRefresh={refresh}
        />
      </section>

      {overview?.error && <p className="data-note data-warn mt-4">行情提示：{overview.error}</p>}
    </div>
  );
}
