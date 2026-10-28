"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, RefreshCw, Target } from "lucide-react";
import SectorMonitor from "@/components/dashboard/SectorMonitor";
import MarketBreadth from "@/components/dashboard/MarketBreadth";
import GainersLosers from "@/components/dashboard/GainersLosers";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import { PHASE_LABEL, fmtAmount, fmtInflow, fmtPct, timeOnly, tone } from "@/lib/market";
import type { SectorBoard } from "@/types";

function IndexStrip({
  indices,
}: {
  indices: { code: string; name: string; price: number | null; change_pct: number | null; amount: number | null }[];
}) {
  if (indices.length === 0) return null;
  return (
    <div className="index-strip">
      {indices.map((idx) => (
        <div className="index-strip-cell" key={idx.code}>
          <div className="index-name">{idx.name}</div>
          <div className={`index-price num ${tone(idx.change_pct)}`}>{idx.price === null ? "—" : idx.price.toFixed(2)}</div>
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
  mode = "change",
  emptyText,
}: {
  title: string;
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

  // 金刚区「涨跌榜 / 市场宽度」是跨页锚点链接（/sectors#sec-movers）。
  // Next 客户端导航带 hash 不会自动滚动；且导航用的是 pushState（不触发
  // hashchange），本 effect 挂载时 hash 可能还没写进 location。所以用
  // 100ms 轮询等 hash + 元素同时就绪（上限 ~2s），再延迟一拍滚过去，
  // 避免滚完又被首帧表格骨架顶走。
  useEffect(() => {
    let tries = 0;
    let done = false;
    let timer = 0;
    const poll = () => {
      if (done) return;
      const hash = location.hash;
      if (hash) {
        const el = document.querySelector(hash);
        if (el) {
          done = true;
          window.setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 350);
          // 首滚之后表格骨架会陆续替换成真实数据，锚点上方的板块表变高会把
          // 锚点顶下去；1.2s 后用无动画滚动校正一次，那时数据基本稳定。
          window.setTimeout(() => el.scrollIntoView({ behavior: "auto", block: "start" }), 1200);
          return;
        }
      }
      if (++tries > 20) return;
      timer = window.setTimeout(poll, 100);
    };
    poll();
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="page-wrap">
      {/* ---------- 内页刊头 ---------- */}
      <section className="page-head">
        <div>
          <div className="kicker">Sectors · 盘中板块监测</div>
          <h1>
            资金往哪里集中，<em>强弱一眼可见</em>。
          </h1>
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
      <div className="section-head" id="sec-sectors">
        <h2>
          板块排行 · <em>谁在领涨</em>
        </h2>
        <span className="no">01 / 板块</span>
      </div>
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
          <FlowBoard
            title="概念板块领先"
            icon={<Target className="h-5 w-5 text-gold" />}
            boards={overview?.top_concept_boards ?? []}
            mode="leader"
            emptyText="暂无概念板块数据。"
          />
          <FlowBoard
            title="领跌行业板块"
            icon={<ArrowDownRight className="h-5 w-5 text-ink-faint" />}
            boards={overview?.bottom_industry_boards ?? []}
            emptyText="暂无数据。"
          />
        </aside>
      </section>

      {/* ---------- 02 宽度 ---------- */}
      <div className="section-head" id="sec-breadth">
        <h2>
          市场宽度 · <em>涨跌分布</em>
        </h2>
        <span className="no">02 / 宽度</span>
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

      {/* ---------- 03 涨跌榜（2026-10-24 从盘前页划入：盘中个股强弱归这里） ---------- */}
      <div className="section-head" id="sec-movers">
        <h2>
          个股涨跌榜 · <em>强弱两端</em>
        </h2>
        <span className="no">03 / 涨跌榜</span>
      </div>
      <div className="bento">
        <div className="b-12 bcell">
          <GainersLosers />
        </div>
      </div>

      <div className="section-head">
        <h2>
          继续核对 · <em>其他入口</em>
        </h2>
        <span className="no">04 / 下一步</span>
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
