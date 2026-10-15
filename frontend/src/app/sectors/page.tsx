"use client";

import Link from "next/link";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, RefreshCw, Target } from "lucide-react";
import SectorMonitor from "@/components/dashboard/SectorMonitor";
import MarketBreadth from "@/components/dashboard/MarketBreadth";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import { PHASE_LABEL, fmtAmount, fmtInflow, fmtPct, timeOnly, tone } from "@/lib/market";
import type { SectorBoard } from "@/types";

function IndexStrip({
  indices,
}: {
  indices: { code: string; name: string; price: number; change_pct: number; amount: number | null }[];
}) {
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
  hint,
  icon,
  boards,
  mode = "change",
  emptyText,
}: {
  title: string;
  hint: string;
  icon: React.ReactNode;
  boards: SectorBoard[];
  mode?: "change" | "leader";
  emptyText: string;
}) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{hint}</p>
        </div>
        {icon}
      </div>
      {boards.length === 0 ? (
        <div className="panel-body">
          <p className="empty-copy">{emptyText}</p>
        </div>
      ) : (
        <ul className="flow-list">
          {boards.map((b) => (
            <li key={b.code}>
              <span className="flow-name">{b.name}</span>
              <span className={`num ${tone(b.change_pct)}`}>{fmtPct(b.change_pct)}</span>
              {mode === "leader" ? (
                <span className="flow-amount muted">{b.leader_name || "—"}</span>
              ) : (
                <span className={`num ${tone(b.main_inflow)} flow-amount`}>{fmtInflow(b.main_inflow)}</span>
              )}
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
      {/* ---------- 内页刊头 ---------- */}
      <section className="page-head">
        <div>
          <div className="kicker">Sectors · 盘中板块监测</div>
          <h1>
            资金往哪里集中，<em>强弱一眼可见</em>。
          </h1>
          <p className="lede">
            按涨幅与主力净流入跟踪全部板块，标出新晋与涨速异动，可展开查看成分股。判断指数涨跌的「真实度」，
            先看板块，再看指数。
          </p>
        </div>
        <div className="page-head-tools">
          <span className={`phase-chip ${phase === "trading" ? "live" : ""}`}>{PHASE_LABEL[phase]}</span>
          {overview?.as_of && <span className="page-head-time">数据 {timeOnly(overview.as_of)}</span>}
          <button type="button" className="refresh-btn" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "spin" : ""}`} />
            刷新
          </button>
        </div>
      </section>

      <IndexStrip indices={overview?.indices ?? []} />

      {overview?.error && (
        <div className="alert-note alert-note-flush">
          <AlertTriangle />
          <span>行情提示：{overview.error}</span>
        </div>
      )}

      {/* ---------- 01 板块 ---------- */}
      <div className="section-head">
        <h2>
          板块排行 · <em>谁在领涨</em>
        </h2>
        <span className="no">01 / 板块</span>
        <span className="sub">行业与概念双口径 · 主力净流入含超大单与大单</span>
      </div>
      <section className="sector-layout">
        <div className="sector-main">
          <SectorMonitor limit={30} />
        </div>

        <aside className="side-stack">
          <FlowBoard
            title="主力净流入居前"
            hint="超大单 + 大单净额"
            icon={<ArrowUpRight className="h-5 w-5 text-up" />}
            boards={overview?.top_inflow_boards ?? []}
            emptyText="暂无主力资金数据（数据源可能已降级）。"
          />
          <FlowBoard
            title="主力净流出居前"
            hint="超大单 + 大单净额"
            icon={<ArrowDownRight className="h-5 w-5 text-down" />}
            boards={overview?.top_outflow_boards ?? []}
            emptyText="暂无主力资金数据。"
          />
          <FlowBoard
            title="概念板块领先"
            hint="题材活跃度（概念口径）"
            icon={<Target className="h-5 w-5 text-gold" />}
            boards={overview?.top_concept_boards ?? []}
            mode="leader"
            emptyText="暂无概念板块数据。"
          />
          <FlowBoard
            title="领跌行业板块"
            hint="主力资金（超大单 + 大单）净额"
            icon={<ArrowDownRight className="h-5 w-5 text-ink-faint" />}
            boards={overview?.bottom_industry_boards ?? []}
            emptyText="暂无数据。"
          />
        </aside>
      </section>

      {/* ---------- 02 宽度 ---------- */}
      <div className="section-head">
        <h2>
          市场宽度 · <em>涨跌分布</em>
        </h2>
        <span className="no">02 / 宽度</span>
        <span className="sub">涨跌家数、分布与封板质量</span>
      </div>
      <div className="bento">
        <div className="b-12 bcell">
          <MarketBreadth
            overview={overview}
            loading={loading}
            refreshing={refreshing}
            phase={phase}
            onRefresh={refresh}
          />
        </div>
      </div>

      <div className="section-head">
        <h2>
          继续核对 · <em>其他入口</em>
        </h2>
        <span className="no">03 / 下一步</span>
      </div>
      <div className="bento">
        <div className="b-12 bcell">
          <div className="card-actions" style={{ marginTop: 0 }}>
            <Link href="/" className="primary-btn">
              返回盘前简报
            </Link>
            <Link href="/watchlist" className="ghost-btn">
              盘后自选
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
