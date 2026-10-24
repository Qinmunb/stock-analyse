"use client";

import { Activity, AlertTriangle, RefreshCw } from "lucide-react";
import { useWatchlist } from "@/hooks/useWatchlist";
import { fmtAmount, fmtPct, tone } from "@/lib/market";
import WatchAddButton from "@/components/watch/WatchAddButton";
import type { WatchBoard, WatchPick, WatchlistResult } from "@/types";

/**
 * 盘后筛选页（2026-10-24 从自选页拆出）。
 * ------------------------------------------------------------
 * 自选页原来一页两个标签：「我的自选」+「盘后筛选」，和首页瘦身前
 * 的问题一样——两种使用时机（盘中看票 / 收盘后筛票）挤在一页。
 * 现在拆成独立页面：筛选的三条件漏斗、入选表、板块参考全在这里，
 * 自选页只留「我的票」。默认主题晨樱粉（盘后=傍晚）。
 */

/* ---------- 条件漏斗 ---------- */

function Funnel({ data }: { data: WatchlistResult }) {
  const f = data.funnel;
  if (!f) return null;

  const steps = [
    { key: "universe", label: "全市场", value: f.universe, note: "沪深 A 股（含 ST/停牌）" },
    { key: "limit_up", label: "① 五日内涨停", value: f.limit_up, note: "近 5 个交易日出现过涨停" },
    {
      key: "pullback",
      label: "② 三日内回调 ≤ 10%",
      value: f.pullback,
      note: "近 3 个交易日累计跌幅不超过 10%",
    },
    {
      key: "board_hold",
      label: "③ 板块不破 10 日线",
      value: f.board_hold,
      note: "所属行业板块连续 3 日收在 10 日线上方",
    },
  ];

  return (
    <div className="watch-funnel">
      <div className="funnel-steps">
        {steps.map((s, i) => (
          <div className="funnel-step" key={s.key}>
            <span className="fs-idx">{i === 0 ? "样本" : i}</span>
            <span className="fs-label">{s.label}</span>
            <b className="fs-value">{s.value.toLocaleString()}</b>
            <span className="fs-note">{s.note}</span>
          </div>
        ))}
      </div>
      {f.no_board > 0 && (
        <p className="funnel-foot">
          另有 <b>{f.no_board}</b> 只已满足条件 ①②，但所属板块站不上 10 日线（或取不到板块数据）而落选。
          三条件为「同时满足」，缺一不可。
        </p>
      )}
    </div>
  );
}

/* ---------- 入选个股表 ---------- */

function PickTable({
  items,
  live = false,
  emptyHint,
}: {
  items: WatchPick[];
  live?: boolean;
  emptyHint?: string;
}) {
  if (!items.length) {
    return (
      <div className="empty-block">
        <p className="empty-copy">
          {emptyHint ||
            "本次扫描没有同时满足三个条件的个股。这不是故障——三个条件取交集后本就所剩不多。"}
        </p>
      </div>
    );
  }

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>证券</th>
            <th className="ta-r">现价</th>
            <th className="ta-r">当日</th>
            <th className="ta-r">① 涨停</th>
            <th className="ta-r">② 3 日</th>
            <th className="ta-r">③ 所属板块</th>
            <th className="ta-r">{live ? "板块当日" : "板块站位"}</th>
            <th className="ta-r">换手</th>
            <th className="ta-r">市值</th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => (
            <tr key={s.code}>
              <td>
                <div className="stock-cell">
                  <b>{s.name}</b>
                  <small>{s.code}</small>
                </div>
                <WatchAddButton code={s.code} name={s.name} />
              </td>
              <td className="num ta-r" data-label="现价">
                {s.price ? s.price.toFixed(2) : "—"}
              </td>
              <td className={`num ta-r ${tone(s.change_pct)}`} data-label="当日">
                {fmtPct(s.change_pct)}
              </td>
              <td className="ta-r" data-label="① 涨停">
                <span className="trigger up">
                  {s.days_since_limit_up == null
                    ? "—"
                    : s.days_since_limit_up === 0
                      ? "今日涨停"
                      : `T-${s.days_since_limit_up}`}
                </span>
                {s.streak && s.streak > 1 ? <small className="streak-tag">{s.streak} 连板</small> : null}
              </td>
              <td className={`num ta-r ${tone(s.change_3d)}`} data-label="② 3 日">
                {fmtPct(s.change_3d)}
              </td>
              <td className="ta-r" data-label="③ 所属板块">
                <div className="stock-cell">
                  <b>{s.board_name || "—"}</b>
                  <small>{s.board_code || ""}</small>
                </div>
              </td>
              <td className="ta-r" data-label={live ? "板块当日" : "板块站位"}>
                {live ? (
                  <>
                    <span className={`trigger ${(s.board_live_change_pct ?? 0) >= 0 ? "up" : "down"}`}>
                      {fmtPct(s.board_live_change_pct)}
                    </span>
                    <small className="streak-tag">
                      破位 {s.board_live_gap_pct?.toFixed(2) ?? "—"}%
                    </small>
                  </>
                ) : (
                  <>
                    <span className="trigger up">+{s.board_gap_pct?.toFixed(2) ?? "—"}%</span>
                    <small className="streak-tag">守 {s.board_hold_days ?? 0} 日</small>
                  </>
                )}
              </td>
              <td className="num ta-r" data-label="换手">
                {s.turnover_rate != null ? `${s.turnover_rate.toFixed(2)}%` : "—"}
              </td>
              <td className="num ta-r" data-label="市值">
                {s.market_cap ? fmtAmount(s.market_cap) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- 板块参考表 ---------- */

function BoardTable({ items }: { items: WatchBoard[] }) {
  if (!items.length) {
    return (
      <div className="empty-block">
        <p className="empty-copy">本次扫描没有站上 10 日线的行业板块。</p>
      </div>
    );
  }

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>板块</th>
            <th className="ta-r">当日</th>
            <th className="ta-r">前一日</th>
            <th className="ta-r">离 10 日线</th>
            <th className="ta-c">连续收涨</th>
            <th className="ta-r">守住 10 日线</th>
            <th className="ta-r">成交额</th>
            <th>领涨股</th>
          </tr>
        </thead>
        <tbody>
          {items.map((b) => (
            <tr key={b.code}>
              <td>
                <div className="stock-cell">
                  <b>{b.name}</b>
                  <small>{b.code}</small>
                </div>
              </td>
              <td className={`num ta-r ${tone(b.change_1d)}`} data-label="当日">
                {fmtPct(b.change_1d)}
              </td>
              <td className={`num ta-r ${tone(b.change_2d)}`} data-label="前一日">
                {fmtPct(b.change_2d)}
              </td>
              <td className={`num ta-r ${tone(b.gap_pct)}`} data-label="离 10 日线">
                {b.gap_pct != null ? `+${b.gap_pct.toFixed(2)}%` : "—"}
                {b.ma10 ? <small className="streak-tag">MA10 {b.ma10.toFixed(2)}</small> : null}
              </td>
              <td className="ta-c" data-label="连续收涨">
                <StreakBar streak={b.streak} />
              </td>
              <td className="ta-r" data-label="守住 10 日线">
                <span className="trigger up">{b.hold_days ?? 0} 日</span>
              </td>
              <td className="num ta-r" data-label="成交额">
                {b.turnover ? fmtAmount(b.turnover) : "—"}
              </td>
              <td className="num" data-label="领涨股">
                {b.leader_name || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StreakBar({ streak }: { streak: number }) {
  const n = Math.max(2, Math.min(8, streak || 2));
  return (
    <span className="streak-bar" title={`连续 ${streak} 日收涨`}>
      {Array.from({ length: n }).map((_, i) => (
        <i key={i} className={i < streak ? "on" : ""} />
      ))}
    </span>
  );
}

/* ---------- 页面 ---------- */

export default function ScreenPage() {
  const { data, status, loading, error, scan, reload } = useWatchlist();

  const picks = data?.picks;
  const boards = data?.board_ref;

  return (
    <div className="page-wrap">
      <section className="page-head">
        <div>
          <div className="kicker">Screen · 盘后筛选</div>
          <h1>
            筛出来的票，<em>条件全公开</em>。
          </h1>
        </div>
      </section>

      <div className="screen-bar">
        <div className="screen-bar-info">
          {status?.cached ? (
            <>
              <span className="screen-date">
                产物 {status.trade_date}
                {status.stale ? "（非当日）" : ""}
              </span>
              {data?.scan && (
                <span className="screen-meta">
                  扫描 {data.scan.scanned.toLocaleString()} 只 · {data.scan.boards_scanned} 个板块 ·
                  耗时 {(data.scan.elapsed_ms / 1000).toFixed(1)}s
                  {data.from_cache ? " · 来自缓存" : ""}
                </span>
              )}
            </>
          ) : (
            <span className="screen-meta">还没有扫描产物</span>
          )}
        </div>
        <div className="screen-bar-acts">
          <button className="refresh-btn" onClick={reload} disabled={loading}>
            <RefreshCw className={loading ? "spin" : ""} />
            读取已有
          </button>
          <button className="primary-btn" onClick={scan} disabled={loading}>
            <Activity className={loading ? "spin" : ""} />
            {loading ? "扫描中…" : "扫描全市场"}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert-note alert-note-flush" style={{ marginTop: 16 }}>
          <AlertTriangle />
          <span>{error}</span>
        </div>
      )}

      {!data && !loading && (
        <div className="empty-block" style={{ padding: "40px 20px" }}>
          <p className="empty-copy">
            还没有扫描结果。点上方「扫描全市场」开始：全市场约 5500 只个股先取行情，
            再对其中近期涨停过的个股逐只核验条件，通常二三十秒。
          </p>
          <p className="data-note" style={{ marginTop: 14 }}>
            结果按交易日缓存到本地，当天再次打开会直接读取产物，不必重复扫描。
          </p>
        </div>
      )}

      {loading && !data && (
        <div className="empty-block" style={{ padding: "40px 20px" }}>
          <p className="empty-copy">正在扫描全市场行情与板块序列，请保持页面打开…</p>
          <p className="data-note" style={{ marginTop: 14 }}>
            扫描过程中可以切到其他页面或别的标签，后端仍在继续。
          </p>
        </div>
      )}

      {data && (
        <>
          <p className="watch-intro">
            三条件「与」筛选：5 日内涨停 · 3 日累计回调 ≤10% · 所属板块不破 10 日线。
          </p>

          <div className="watch-layout">
            <div className="watch-panel">
              <div className="watch-head">
                <div>
                  <div className="lbl">筛选结果</div>
                  <h2>
                    同时满足三条件 <em>{picks?.count ?? 0}</em> 只
                  </h2>
                </div>
                <span className="cnt">{picks?.count ?? 0}</span>
                <div className="acts">
                  <span className="page-head-time">生成于 {data.generated_at || "—"}</span>
                </div>
              </div>

              <Funnel data={data} />

              <div className="watch-rule">
                <span>
                  <b>筛选口径</b> · ① 涨停：东财涨停池判定，收盘价触板即计入；
                  ② 回调：近 3 个交易日累计涨跌幅 ≥ −10%（强势整理，不是破位）；
                  ③ 板块：行业板块指数最近 3 个交易日收盘都在自身 10 日线上方。
                  ST 与停牌股按原样保留，不做剔除。条件缺失数据一律「不入选」而不是放行。
                </span>
              </div>

              <div className="watch-group">
                <div className="watch-group-head">
                  <span className="dot" />
                  <span className="g-name">{picks?.label || "同时满足三条件"}</span>
                  <span className="g-hint">{picks?.hint || ""}</span>
                  <span className="g-cnt">{picks?.count ?? 0}</span>
                </div>
                <PickTable
                  items={picks?.items || []}
                  emptyHint={
                    (data.picks_live_broken?.count ?? 0) > 0
                      ? `截至昨收有 ${data.picks_live_broken?.count} 只同时满足三条件，但所属板块今天全部跌破 10 日线 —— 见下方「板块盘中已破位」，条件 ③ 已不成立。`
                      : undefined
                  }
                />
              </div>

              {/* 板块当日已破位的那批：不删，单独挂出来提醒。
                  盘后口径下它们确实符合三条件，但今天板块已经跌到 10 日线下方。 */}
              {(data.picks_live_broken?.count ?? 0) > 0 && (
                <div className="watch-group broken">
                  <div className="watch-group-head">
                    <span className="dot warn" />
                    <span className="g-name">{data.picks_live_broken?.label}</span>
                    <span className="g-hint">
                      截至昨收符合三条件，但所属板块今天已跌破 10 日线
                    </span>
                    <span className="g-cnt">{data.picks_live_broken?.count ?? 0}</span>
                  </div>
                  <PickTable items={data.picks_live_broken?.items || []} live />
                </div>
              )}

              <div className="watch-group">
                <div className="watch-group-head">
                  <span className="dot" />
                  <span className="g-name">{boards?.label || "板块参考"}</span>
                  <span className="g-hint">{boards?.hint || ""}</span>
                  <span className="g-cnt">{boards?.count ?? 0}</span>
                </div>
                <BoardTable items={boards?.items || []} />
              </div>

              {data.sources?.length > 0 && (
                <p className="data-note">
                  数据源：
                  {data.sources.map((s, i) => (
                    <span key={s.name}>
                      {i > 0 ? " · " : ""}
                      {s.name}
                      {s.ok ? " 正常" : " 不可用"}
                    </span>
                  ))}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
