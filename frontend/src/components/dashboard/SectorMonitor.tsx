"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Crown,
  Pause,
  Play,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import { useBoardStocks, useSectorMonitor } from "@/hooks/useSectorMonitor";
import { PHASE_LABEL, fmtInflow, fmtPct, timeOnly, tone } from "@/lib/market";
import WatchAddButton from "@/components/watch/WatchAddButton";
import type { BoardSort, BoardType, SectorWatchRow } from "@/types";

interface Props {
  initialBoardType?: BoardType;
  initialSort?: BoardSort;
  limit?: number;
  compact?: boolean;
}

const SORT_LABEL: Record<BoardSort, string> = {
  change: "按涨幅",
  inflow: "按主力净流入",
  turnover: "按成交额",
};

/** 涨跌家数微条：直观看出板块内是普涨还是分化。 */
function UpDownBar({ up, down }: { up: number | null; down: number | null }) {
  if (up === null || down === null || up + down === 0) {
    return <span className="ud-empty">—</span>;
  }
  const total = up + down;
  const upPct = (up / total) * 100;
  return (
    <span className="ud-bar" title={`${up} 家上涨 / ${down} 家下跌`}>
      <span className="ud-up" style={{ width: `${upPct}%` }} />
      <span className="ud-down" style={{ width: `${100 - upPct}%` }} />
      <span className="ud-text num">
        {up}/{down}
      </span>
    </span>
  );
}

function BoardRow({ row, onToggle, expanded }: { row: SectorWatchRow; onToggle: () => void; expanded: boolean }) {
  const { data, loading } = useBoardStocks(expanded ? row.code : null, 12);
  const t = tone(row.change_pct);

  return (
    <div className={`board-row ${row.surged ? "is-surged" : ""}`}>
      <button
        type="button"
        className="board-main"
        onClick={onToggle}
        aria-expanded={expanded}
        title={expanded ? "收起成分股" : "展开成分股"}
      >
        <span className="rank-cell">
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <b className="num">#{row.rank}</b>
          {row.rankDelta !== 0 && (
            <span className={`rank-delta ${row.rankDelta > 0 ? "up" : "down"}`}>
              {row.rankDelta > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
              {Math.abs(row.rankDelta)}
            </span>
          )}
        </span>

        <span className="board-name-cell">
          <span className="board-name">{row.name}</span>
          {row.fresh && <span className="badge badge-fresh">新晋</span>}
          {row.surged && (
            <span className="badge badge-surge">
              <Zap className="h-3 w-3" />
              异动 {row.changeDelta > 0 ? "+" : ""}
              {row.changeDelta.toFixed(2)}
            </span>
          )}
          {row.source === "sina" && <span className="badge badge-degraded">降级源</span>}
        </span>

        <span className={`board-change num ${t}`}>{fmtPct(row.change_pct)}</span>

        <span className="board-flow num" title="主力净流入（超大单+大单）">
          {row.main_inflow === null ? "—" : fmtInflow(row.main_inflow)}
        </span>

        <span className="board-breadth">
          <UpDownBar up={row.up_count} down={row.down_count} />
        </span>

        <span className="board-leader" title="领涨股">
          {row.leader_name ? (
            <>
              <Crown className="h-3.5 w-3.5" />
              <span className="leader-name">{row.leader_name}</span>
              <span className={`num ${tone(row.leader_change_pct)}`}>{fmtPct(row.leader_change_pct, 2)}</span>
            </>
          ) : (
            "—"
          )}
        </span>
      </button>

      {expanded && (
        <div className="stock-drawer">
          {loading && <div className="drawer-note">正在读取 {row.name} 成分股…</div>}
          {!loading && (!data || data.error || data.stocks.length === 0) && (
            <div className="drawer-note">{data?.error || "该板块暂无可显示的成分股数据。"}</div>
          )}
          {!loading && data && data.stocks.length > 0 && (
            <ul className="stock-lines">
              {data.stocks.map((stock) => (
                <li key={stock.code}>
                  <span className="stock-nm">{stock.name}</span>
                  <span className="stock-cd num">{stock.code}</span>
                  <span className={`num ${tone(stock.change_pct)}`}>{fmtPct(stock.change_pct)}</span>
                  <span className="num text-ink-soft">
                    {stock.main_inflow === null ? "—" : fmtInflow(stock.main_inflow)}
                  </span>
                  <WatchAddButton code={stock.code} name={stock.name} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default function SectorMonitor({
  initialBoardType = "industry",
  initialSort = "change",
  limit = 12,
  compact = false,
}: Props) {
  const [boardType, setBoardType] = useState<BoardType>(initialBoardType);
  const [sort, setSort] = useState<BoardSort>(initialSort);
  const [expanded, setExpanded] = useState<string | null>(null);

  const { rows, meta, loading, refreshing, paused, setPaused, phase, lastUpdated, surgedRows, freshRows, refresh } =
    useSectorMonitor({ boardType, sort, limit });

  const strongest = rows[0];

  return (
    <section className={`panel monitor-panel ${compact ? "compact" : ""}`}>
      <div className="panel-header">
        <div>
          <h2>盘中领涨板块监测</h2>
          {strongest && (
            <p>
              {`当前最强：${strongest.name} ${fmtPct(strongest.change_pct)}`}
              {meta.total > 0 && ` · 覆盖 ${meta.total} 个板块`}
            </p>
          )}
        </div>
        <div className="monitor-tools">
          <span className={`phase-chip ${phase === "trading" ? "live" : ""}`}>{PHASE_LABEL[phase]}</span>
          <button
            type="button"
            className="refresh-btn"
            onClick={() => setPaused(!paused)}
            title={paused ? "恢复自动刷新" : "暂停自动刷新"}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? "已暂停" : "自动"}
          </button>
          <button type="button" className="refresh-btn" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "spin" : ""}`} />
            刷新
          </button>
        </div>
      </div>

      {/* 切换与排序 */}
      <div className="monitor-toolbar">
        <div className="seg" role="tablist" aria-label="板块类型">
          {(["industry", "concept"] as BoardType[]).map((type) => (
            <button
              key={type}
              type="button"
              role="tab"
              aria-selected={boardType === type}
              className={`seg-btn ${boardType === type ? "active" : ""}`}
              onClick={() => setBoardType(type)}
            >
              {type === "industry" ? "行业板块" : "概念板块"}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="排序方式">
          {(["change", "inflow"] as BoardSort[]).map((key) => (
            <button
              key={key}
              type="button"
              className={`seg-btn ${sort === key ? "active" : ""}`}
              onClick={() => setSort(key)}
            >
              {SORT_LABEL[key]}
            </button>
          ))}
        </div>
      </div>

      {/* 异动速览 */}
      {(surgedRows.length > 0 || freshRows.length > 0) && (
        <div className="surge-strip">
          <Zap className="h-4 w-4" />
          <div>
            {surgedRows.length > 0 && (
              <p>
                <b>{surgedRows.length} 个板块涨速加快</b>：
                {surgedRows
                  .slice(0, 5)
                  .map((r) => `${r.name}(${r.changeDelta > 0 ? "+" : ""}${r.changeDelta.toFixed(2)}pt)`)
                  .join("、")}
              </p>
            )}
            {freshRows.length > 0 && (
              <p>
                <b>新进入前列</b>：{freshRows.slice(0, 5).map((r) => r.name).join("、")}
              </p>
            )}
          </div>
        </div>
      )}

      {/* 表头 */}
      <div className="board-head" aria-hidden="true">
        <span>名次</span>
        <span>板块</span>
        <span className="ta-r">涨跌幅</span>
        <span className="ta-r">主力净流入</span>
        <span className="ta-c">涨跌家数</span>
        <span>领涨股</span>
      </div>

      <div className="board-list">
        {loading && rows.length === 0 &&
          Array.from({ length: 6 }).map((_, i) => <div key={i} className="board-skeleton" />)}

        {!loading && rows.length === 0 && (
          <div className="p-5 empty-copy">
            {meta.error
              ? `板块数据不可用：${meta.error}`
              : "当前没有板块数据，数据服务可能暂时不可用。"}
          </div>
        )}

        {rows.map((row) => (
          <BoardRow
            key={row.code}
            row={row}
            expanded={expanded === row.code}
            onToggle={() => setExpanded(expanded === row.code ? null : row.code)}
          />
        ))}
      </div>

      <div className="monitor-foot">
        <span>
          数据时间 <b className="num">{meta.asOf ? timeOnly(meta.asOf) : "—"}</b>
          {lastUpdated && <> · 刷新于 <b className="num">{lastUpdated.toLocaleTimeString("zh-CN", { hour12: false })}</b></>}
        </span>
        <span>
          {paused
            ? "自动刷新已暂停"
            : phase === "trading"
              ? "交易中每 15 秒自动刷新"
              : phase === "weekend" || phase === "closed"
                ? "休市期间不自动刷新，可手动刷新"
                : "非连续竞价时段降低刷新频率"}
        </span>
      </div>

      {meta.degraded && (
        <p className="data-note data-warn">
          <AlertTriangle className="inline h-3.5 w-3.5" /> 板块数据已降级到新浪源，主力净流入与涨跌家数不可用（涨跌幅与领涨股仍然可靠）。
        </p>
      )}
    </section>
  );
}
