"use client";

import { Activity, AlertTriangle, RefreshCw } from "lucide-react";
import { useWatchlist } from "@/hooks/useWatchlist";
import { fmtAmount, fmtPct, tone } from "@/lib/market";
import type { WatchBoard, WatchStock } from "@/types";

/* ---------- 个股表 ---------- */

function StockTable({
  items,
  kind,
}: {
  items: WatchStock[];
  kind: "limit_up" | "sharp_drop";
}) {
  if (!items.length) {
    return (
      <div className="empty-block">
        <p className="empty-copy">本次扫描没有满足条件的个股。</p>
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
            {kind === "limit_up" ? (
              <>
                <th className="ta-r">5 日内</th>
                <th className="ta-r">涨停日</th>
                <th className="ta-r">换手</th>
              </>
            ) : (
              <>
                <th className="ta-r">3 日累计</th>
                <th className="ta-r">换手</th>
              </>
            )}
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
              </td>
              <td className="num ta-r">{s.price ? s.price.toFixed(2) : "—"}</td>
              <td className={`num ta-r ${tone(s.change_pct)}`}>{fmtPct(s.change_pct)}</td>

              {kind === "limit_up" ? (
                <>
                  <td className="ta-r">
                    <span className="trigger up">
                      {s.days_since_limit_up == null
                        ? "—"
                        : s.days_since_limit_up === 0
                          ? "今日涨停"
                          : `T-${s.days_since_limit_up}`}
                    </span>
                  </td>
                  <td className="num ta-r">{s.limit_up_date || "—"}</td>
                  <td className="num ta-r">
                    {s.turnover_rate != null ? `${s.turnover_rate.toFixed(2)}%` : "—"}
                  </td>
                </>
              ) : (
                <>
                  <td className="ta-r">
                    <span className="trigger down">
                      {s.drop_3d_pct != null ? fmtPct(s.drop_3d_pct) : "—"}
                    </span>
                  </td>
                  <td className="num ta-r">
                    {s.turnover_rate != null ? `${s.turnover_rate.toFixed(2)}%` : "—"}
                  </td>
                </>
              )}

              <td className="num ta-r">{s.market_cap ? fmtAmount(s.market_cap) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- 板块表 ---------- */

function StreakBar({ streak }: { streak: number }) {
  const n = Math.max(2, Math.min(6, streak || 2));
  return (
    <span className="streak-bar" title={`连续 ${streak} 日收涨`}>
      {Array.from({ length: n }).map((_, i) => (
        <i key={i} className={i < streak ? "on" : ""} />
      ))}
    </span>
  );
}

function BoardTable({ items }: { items: WatchBoard[] }) {
  if (!items.length) {
    return (
      <div className="empty-block">
        <p className="empty-copy">本次扫描没有连续两日收涨的板块。</p>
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
            <th className="ta-r">两日合计</th>
            <th className="ta-c">连涨</th>
            <th className="ta-r">成交额</th>
            <th>领涨股</th>
          </tr>
        </thead>
        <tbody>
          {items.map((b) => {
            const twoDay =
              (b.change_1d ?? 0) + (b.change_2d ?? 0) || b.change_pct;
            return (
              <tr key={b.code}>
                <td>
                  <div className="stock-cell">
                    <b>{b.name}</b>
                    <small>{b.code}</small>
                  </div>
                </td>
                <td className={`num ta-r ${tone(b.change_1d ?? b.change_pct)}`}>
                  {fmtPct(b.change_1d ?? b.change_pct)}
                </td>
                <td className={`num ta-r ${tone(b.change_2d)}`}>{fmtPct(b.change_2d)}</td>
                <td className={`num ta-r ${tone(twoDay)}`}>{fmtPct(twoDay)}</td>
                <td className="ta-c">
                  <StreakBar streak={b.streak} />
                </td>
                <td className="num ta-r">{b.turnover ? fmtAmount(b.turnover) : "—"}</td>
                <td className="num">{b.leader_name || "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- 页面 ---------- */

export default function WatchlistPage() {
  const { data, status, loading, error, scan, reload } = useWatchlist();

  const groups = data
    ? [
        {
          key: "limit_up_recent",
          label: data.limit_up_recent.label,
          hint: data.limit_up_recent.hint,
          count: data.limit_up_recent.count,
          body: <StockTable items={data.limit_up_recent.items} kind="limit_up" />,
        },
        {
          key: "sharp_drop",
          label: data.sharp_drop.label,
          hint: data.sharp_drop.hint,
          count: data.sharp_drop.count,
          body: <StockTable items={data.sharp_drop.items} kind="sharp_drop" />,
        },
        {
          key: "board_streak",
          label: data.board_streak.label,
          hint: data.board_streak.hint,
          count: data.board_streak.count,
          body: <BoardTable items={data.board_streak.items} />,
        },
      ]
    : [];

  const total = groups.reduce((n, g) => n + g.count, 0);

  return (
    <div className="page-wrap">
      <section className="page-head">
        <div>
          <div className="kicker">Watchlist · 盘后自选</div>
          <h1>
            今天市场留下了<em>哪些痕迹</em>。
          </h1>
          <p className="lede">
            收盘后对全市场做一次扫描：近 5 个交易日出现过涨停的个股、近 3 个交易日累计跌幅超过 10%
            的个股，以及连续两个交易日收涨的板块。只做事实筛选，不做推荐。
          </p>
        </div>
        <div className="page-head-tools">
          {status?.cached && (
            <span className="page-head-time">
              产物 {status.trade_date}
              {status.stale ? "（非当日）" : ""}
            </span>
          )}
          <button className="refresh-btn" onClick={reload} disabled={loading}>
            <RefreshCw className={loading ? "spin" : ""} />
            读取已有结果
          </button>
          <button className="primary-btn" onClick={scan} disabled={loading}>
            <Activity className={loading ? "spin" : ""} />
            {loading ? "扫描中…" : "扫描全市场"}
          </button>
        </div>
      </section>

      {error && (
        <div className="alert-note alert-note-flush" style={{ marginTop: 20 }}>
          <AlertTriangle />
          <span>{error}</span>
        </div>
      )}

      {!data && !loading && (
        <div className="bento" style={{ marginTop: 24 }}>
          <div className="b-12 bcell">
            <div className="empty-block" style={{ padding: "56px 24px" }}>
              <p className="empty-copy">
                还没有扫描结果。点击右上角「扫描全市场」开始，全市场约 5500 只个股需要逐只取 K 线，
                通常要一两分钟。
              </p>
              <p className="data-note" style={{ marginTop: 14 }}>
                扫描完成后结果按交易日缓存到本地，当天再次打开会直接读取产物，不必重复扫描。
              </p>
            </div>
          </div>
        </div>
      )}

      {loading && !data && (
        <div className="bento" style={{ marginTop: 24 }}>
          <div className="b-12 bcell">
            <div className="empty-block" style={{ padding: "56px 24px" }}>
              <p className="empty-copy">正在扫描全市场行情与板块序列，请保持页面打开…</p>
              <p className="data-note" style={{ marginTop: 14 }}>
                扫描过程中可以切到其他页面，后端仍在继续。
              </p>
            </div>
          </div>
        </div>
      )}

      {data && (
        <>
          <div className="section-head">
            <h2>
              盘后筛选结果 · <em>三类信号</em>
            </h2>
            <span className="no">01 / 结果</span>
            {data.scan && (
              <span className="sub">
                交易日 {data.trade_date} · 扫描 {data.scan.scanned}/{data.scan.universe} 只 ·{" "}
                {data.scan.boards_scanned} 个板块 · 耗时 {(data.scan.elapsed_ms / 1000).toFixed(1)}s
                {data.from_cache ? " · 来自缓存" : ""}
              </span>
            )}
          </div>

          <div className="watch-layout">
            <div className="watch-panel">
              <div className="watch-head">
                <div>
                  <div className="lbl">自选清单</div>
                  <h2>
                    共 <em>{total}</em> 个信号
                  </h2>
                </div>
                <span className="cnt">{total}</span>
                <div className="acts">
                  <span className="page-head-time">生成于 {data.generated_at || "—"}</span>
                </div>
              </div>

              <div className="watch-rule">
                <span>
                  <b>筛选口径</b> · 涨停：收盘价触及该股涨停价即计入；跌超：近 3 个交易日累计跌幅 &gt;
                  10%；连涨：板块指数连续两个交易日收涨。ST 与停牌股按原样保留，不做剔除。
                </span>
              </div>

              {groups.map((g) => (
                <div className="watch-group" key={g.key}>
                  <div className="watch-group-head">
                    <span className="dot" />
                    <span className="g-name">{g.label}</span>
                    <span className="g-hint">{g.hint}</span>
                    <span className="g-cnt">{g.count}</span>
                  </div>
                  {g.body}
                </div>
              ))}
            </div>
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
        </>
      )}
    </div>
  );
}
