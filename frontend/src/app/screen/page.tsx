"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, ChevronDown, RefreshCw } from "lucide-react";
import { useWatchlist } from "@/hooks/useWatchlist";
import { useLiveQuotes, withLivePrice } from "@/hooks/useLiveQuotes";
import { fmtAmount, fmtPct, tone } from "@/lib/market";
import WatchAddButton from "@/components/watch/WatchAddButton";
import AiPicksPanel from "@/components/screen/AiPicksPanel";
import type { WatchBoard, WatchPick, WatchlistResult } from "@/types";

/**
 * 盘后筛选页（2026-10-24 从自选页拆出）。
 * ------------------------------------------------------------
 * 自选页原来一页两个标签：「我的自选」+「盘后筛选」，和首页瘦身前
 * 的问题一样——两种使用时机（盘中看票 / 收盘后筛票）挤在一页。
 * 现在拆成独立页面：筛选的三条件漏斗、入选表、板块参考全在这里，
 * 自选页只留「我的票」。默认主题晨樱粉（盘后=傍晚）。
 *
 * 行情口径（2026-11-06）：扫描产物按交易日缓存，入选表里的现价/当日%
 * 停留在扫描那一刻；挂载后用 /api/stock/quotes 对全部入选代码补一次
 * 实时报价，交易时段内自动轮询，消除「筛选页比行情页旧一截」的延迟。
 */

/* ---------- 条件漏斗（两套方案共用一个组件） ---------- */

function Funnel({ steps, noBoard = 0 }: { steps: { key: string; label: string; value: number; note: string }[]; noBoard?: number }) {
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
      {noBoard > 0 && (
        <p className="funnel-foot">
          另有 <b>{noBoard}</b> 只已满足条件 ①②，但所属板块站不上 10 日线（或取不到板块数据）而落选方案一。
          两套口径均为「同时满足」，缺一不可。
        </p>
      )}
    </div>
  );
}

/* ---------- 入选个股表 ---------- */

function MobilePickCards({ items, live, week, sealed, combo, merged, anomaly }: { items: WatchPick[]; live: boolean; week: boolean; sealed: boolean; combo: boolean; merged: boolean; anomaly: boolean }) {
  const use5d = week || sealed || combo || merged || anomaly;
  return (
    <div className="screen-pick-cards">
      {items.map((stock) => (
        <article className="screen-pick-card" key={stock.code}>
          <div className="screen-pick-heading">
            <div className="screen-pick-identity"><b>{stock.name}</b><small>{stock.code}</small></div>
            <div className="screen-pick-quote"><b>{stock.price != null ? stock.price.toFixed(2) : "—"}</b><span className={tone(stock.change_pct)}>{fmtPct(stock.change_pct)}</span></div>
            <WatchAddButton code={stock.code} name={stock.name} />
          </div>
          <dl className="screen-pick-facts">
            <div><dt>① 涨停（选股日）</dt><dd>{stock.days_since_limit_up == null ? "—" : stock.days_since_limit_up === 0 ? "当日涨停" : "T-" + stock.days_since_limit_up}{stock.streak && stock.streak > 1 ? " · " + stock.streak + " 连板" : ""}</dd></div>
            <div><dt>{use5d ? "② 5日涨幅" : "② 3日涨幅"}</dt><dd className={tone(use5d ? stock.change_5d : stock.change_3d)}>{fmtPct(use5d ? stock.change_5d : stock.change_3d)}</dd></div>
            {merged && <div><dt>命中口径</dt><dd>{stock.merged_hits?.join(" · ") || "—"}</dd></div>}
            {!anomaly && stock.anomaly_forecast == null && stock.anomaly_status && <div><dt>严重异动核验</dt><dd>{stock.anomaly_status}</dd></div>}
            {anomaly && <>
              <div><dt>明日需涨（估算）</dt><dd>{stock.anomaly_need != null ? "+" + stock.anomaly_need.toFixed(3) + "%" : "—"}</dd></div>
              <div><dt>明日触发收盘价</dt><dd>{stock.anomaly_trigger_price?.toFixed(2) ?? "—"} 元</dd></div>
              <div><dt>严重异动规则</dt><dd>{stock.anomaly_rule || "数据待更新"}</dd></div>
              <div><dt>预测假设</dt><dd>基准指数 {stock.anomaly_benchmark || "—"} 明日涨跌 0%</dd></div>
            </>}
            {(week || sealed) && <div><dt>{sealed ? "③ 封板" : "③ 偏离5日线"}</dt><dd>{sealed ? stock.sealed ? "封板" : "未封" : stock.ma5_gap == null ? "—" : fmtPct(stock.ma5_gap)}</dd></div>}
            <div><dt>所属板块</dt><dd>{stock.board_name || "—"}</dd></div>
            <div><dt>{live ? "板块当日 / 破位" : "板块站位 / 守线"}</dt><dd>{live ? fmtPct(stock.board_live_change_pct) + " / " + fmtPct(stock.board_live_gap_pct) : fmtPct(stock.board_gap_pct) + " / " + (stock.board_hold_days ?? 0) + " 日"}</dd></div>
            <div><dt>换手</dt><dd>{stock.turnover_rate != null ? stock.turnover_rate.toFixed(2) + "%" : "—"}</dd></div>
            <div><dt>市值</dt><dd>{stock.market_cap ? fmtAmount(stock.market_cap) : "—"}</dd></div>
          </dl>
        </article>
      ))}
    </div>
  );
}

function PickTable({
  items,
  live = false,
  week = false,
  sealed = false,
  combo = false,
  merged = false,
  anomaly = false,
  emptyHint,
}: {
  items: WatchPick[];
  live?: boolean;
  /** 方案三专用：把「② 3 日」列换成「② 5日涨幅」，并追加「③ 偏离5日线」列 */
  week?: boolean;
  /** 方案四/五（封板口径）专用：② 5日涨幅 + ③ 封板（是/否） */
  sealed?: boolean;
  /** 方案六（四条件·加速封板）：② 5日涨幅 + ③ 偏离5日线 + ④ 开盘涨幅 + ⑤ 封板 */
  combo?: boolean;
  /** 方案九（合并池）：四条件列 + 「命中口径」标签列 */
  merged?: boolean;
  /** 方案十（已剔除·严重异动风险）：② 5日涨幅 + ③ 偏离5日线 + ④ 10日偏离 + ⑤ 触发判定 */
  anomaly?: boolean;
  emptyHint?: string;
}) {
  if (!items.length) {
    return (
      <div className="empty-block">
        <p className="empty-copy">
          {emptyHint ||
            "本次扫描没有同时满足该方案全部条件的个股。这不是故障——多条件取交集后本就所剩不多。"}
        </p>
      </div>
    );
  }
  const use5d = week || sealed || combo || merged || anomaly;
  const wide = combo || merged;
  // 风险/异动列：复用「③ 偏离5日线」，但 ④⑤ 换成「10日累计偏离」与「触发判定」
  const anomalyCols = anomaly;

  return (
    <>
    <MobilePickCards items={items} live={live} week={week} sealed={sealed} combo={combo} merged={merged} anomaly={anomaly} />
    <div className="table-scroll screen-pick-table">
      <table>
        <thead>
          <tr>
            <th>证券</th>
            <th className="ta-r">现价</th>
            <th className="ta-r">当日</th>
            <th className="ta-r">① 涨停</th>
            <th className="ta-r">{use5d ? "② 5日涨幅" : "② 3 日"}</th>
            {anomalyCols ? (
              <>
                <th className="ta-r">③ 偏离5日线</th>
                <th className="ta-r">10日累计偏离</th>
                <th className="ta-r">风险判定</th>
              </>
            ) : wide ? (
              <>
                <th className="ta-r">③ 偏离5日线</th>
                <th className="ta-r">④ 开盘涨幅</th>
                <th className="ta-r">⑤ 封板</th>
              </>
            ) : (
              use5d && <th className="ta-r">{sealed ? "③ 封板" : "③ 偏离5日线"}</th>
            )}
            {merged && <th className="ta-r">命中口径</th>}
            <th className="ta-r">所属板块</th>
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
                  {s.anomaly_forecast == null && s.anomaly_status && <small>{s.anomaly_status}</small>}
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
                      ? "选股日涨停"
                      : `T-${s.days_since_limit_up}`}
                </span>
                {s.streak && s.streak > 1 ? <small className="streak-tag">{s.streak} 连板</small> : null}
              </td>
              <td
                className={`num ta-r ${tone(use5d ? s.change_5d : s.change_3d)}`}
                data-label={use5d ? "② 5日涨幅" : "② 3 日"}
              >
                {fmtPct(use5d ? s.change_5d : s.change_3d)}
              </td>
              {anomalyCols ? (
                <>
                  <td className="num ta-r" data-label="③ 偏离5日线">
                    {s.ma5_gap != null ? `${s.ma5_gap >= 0 ? "+" : ""}${s.ma5_gap.toFixed(2)}%` : "—"}
                  </td>
                  <td className={`num ta-r ${tone(s.anomaly_dev10)}`} data-label="10日累计偏离">
                    {s.anomaly_dev10 != null ? `${s.anomaly_dev10 >= 0 ? "+" : ""}${s.anomaly_dev10.toFixed(2)}%` : "—"}
                  </td>
                  <td className="ta-r" data-label="明日严重异动触发条件">
                    <span className="trigger warn">{s.anomaly_need != null ? "约涨 +" + s.anomaly_need.toFixed(3) + "%" : "待更新"}</span>
                    <small className="streak-tag">触发收盘价 {s.anomaly_trigger_price?.toFixed(2) ?? "—"} 元</small>
                    <small className="streak-tag">{s.anomaly_rule || "—"}</small>
                    <small className="streak-tag">基准 {s.anomaly_benchmark || "—"} 明日涨跌0%</small>
                  </td>
                </>
              ) : wide ? (
                <>
                  <td className="num ta-r" data-label="③ 偏离5日线">
                    {s.ma5_gap != null ? `${s.ma5_gap >= 0 ? "+" : ""}${s.ma5_gap.toFixed(2)}%` : "—"}
                  </td>
                  <td className={`num ta-r ${tone(s.t_open_chg)}`} data-label="④ 开盘涨幅">
                    {fmtPct(s.t_open_chg)}
                  </td>
                  <td className="ta-r" data-label="⑤ 封板">
                    {s.sealed ? (
                      <span className="trigger up">封板</span>
                    ) : (
                      <span className="trigger">未封</span>
                    )}
                  </td>
                </>
              ) : (
                use5d && (
                  <td className="num ta-r" data-label={sealed ? "③ 封板" : "③ 偏离5日线"}>
                    {sealed ? (
                      s.sealed ? (
                        <span className="trigger up">封板</span>
                      ) : (
                        <span className="trigger">未封</span>
                      )
                    ) : s.ma5_gap != null ? (
                      `${s.ma5_gap >= 0 ? "+" : ""}${s.ma5_gap.toFixed(2)}%`
                    ) : (
                      "—"
                    )}
                  </td>
                )
              )}
              {merged && (
                <td className="ta-r" data-label="命中口径">
                  <div className="merged-hits">
                    {(s.merged_hits || []).map((h) => (
                      <span key={h} className="trigger res">
                        {h}
                      </span>
                    ))}
                    {s.merged_hit_count ? (
                      <small className="streak-tag">×{s.merged_hit_count}</small>
                    ) : null}
                  </div>
                </td>
              )}
              <td className="ta-r" data-label="所属板块">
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
    </>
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

/* ---------- 可折叠分组 ----------
   每套口径的名单动辄几十行，平铺时想看下一套条件要滚很久。
   组头做成按钮：折叠态只留一行「口径名 + 条件摘要 + 前几只票 + 数量」，
   展开才渲染漏斗与表格 —— 不渲染而不是 display:none，
   几十行的表格 DOM 不必常驻，滚动和查找都轻。 */
function Group({
  id,
  name,
  hint,
  count,
  warn = false,
  open,
  onToggle,
  preview = [],
  children,
}: {
  id: string;
  name: string;
  hint?: string;
  count: number;
  warn?: boolean;
  open: boolean;
  onToggle: () => void;
  preview?: string[];
  children: React.ReactNode;
}) {
  return (
    <div className={`watch-group ${warn ? "broken" : ""} ${open ? "open" : ""}`}>
      <button
        type="button"
        className="watch-group-head"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={onToggle}
        title={open ? "收起名单与漏斗" : "展开名单与漏斗"}
      >
        <span className={`dot ${warn ? "warn" : ""}`} />
        <span className="g-name">{name}</span>
        <span className="g-hint">{hint}</span>
        {!open && preview.length > 0 && (
          <span className="g-preview">
            {preview.slice(0, 4).join(" / ")}
            {count > preview.length ? ` 等 ${count} 只` : ""}
          </span>
        )}
        <span className="g-cnt">{count}</span>
        <ChevronDown className="g-chev" aria-hidden />
      </button>
      {open && (
        <div className="watch-group-body" id={`${id}-body`}>
          {children}
        </div>
      )}
    </div>
  );
}

/* ---------- 页面 ---------- */

export default function ScreenPage() {
  const { data, status, loading, error, scan, reload, checkedAt } = useWatchlist();
  const intraday = data?.screen_mode === "intraday";
  const stale = !!status && (!!status.stale && status.screen_mode !== "intraday" || !!data && data.trade_date < status.trade_date);

  const picks = data?.picks;
  const picksWeek = data?.picks_week;
  const picksDual = data?.picks_dual;
  const picksTriple = data?.picks_triple;
  const picksCombo = data?.picks_combo;
  const picksStableA = data?.picks_stable_a;
  const picksStableB = data?.picks_stable_b;
  const picksMerged = data?.picks_merged;
  const picksAnomaly = data?.picks_anomaly;
  const boards = data?.board_ref;
  const brokenPicks = data?.picks_live_broken?.items;

  // 全部入选代码去重后批量补实时报价（含盘中已破位组）
  const pickCodes = useMemo(() => {
    const codes = new Set<string>();
    const collect = (items?: { code: string }[]) => items?.forEach((s) => s.code && codes.add(s.code));
    collect(picks?.items);
    collect(picksWeek?.items);
    collect(picksDual?.items);
    collect(picksTriple?.items);
    collect(picksCombo?.items);
    collect(picksStableA?.items);
    collect(picksStableB?.items);
    collect(picksMerged?.items);
    collect(picksAnomaly?.items);
    collect(brokenPicks);
    return [...codes];
  }, [picks, picksWeek, picksDual, picksTriple, picksCombo, picksStableA, picksStableB, picksMerged, picksAnomaly, brokenPicks]);
  const live = useLiveQuotes(pickCodes);
  const liveStamp = live.syncedAt
    ? new Date(live.syncedAt).toLocaleTimeString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" })
    : "";

  // 折叠状态：口径组默认全收起，先给一屏总览；AI 精选默认展开（这页的主动作）
  const [open, setOpen] = useState<Record<string, boolean>>({ ai: true });
  const toggle = (id: string) => setOpen((cur) => ({ ...cur, [id]: !cur[id] }));
  const GROUP_IDS = ["merged", "anomaly", "ai", "stable_a", "stable_b", "picks", "broken", "boards"];
  const anyOpen = GROUP_IDS.some((id) => open[id]);
  // AI 精选组头上的数量由面板回传（批次可能还不存在，不能写死 5）
  const [aiCount, setAiCount] = useState(0);

  // 扫描等待计时：40 秒的空白最容易让人以为卡死，给出秒数就是在说「还在跑」
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!loading) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [loading]);

  return (
    <div className="page-wrap screen-page">
      <section className="page-head">
        <div>
          <div className="kicker">Screen · {intraday || status?.screen_mode === "intraday" ? "盘中预筛" : "股票筛选"}</div>
          <h1>
            筛出来的票，<em>条件全公开</em>。
          </h1>
        </div>
      </section>

      <div className="screen-bar">
        <div className="screen-bar-info">
          {data ? (
            <>
              <span className="screen-date">
                选股日 {data.trade_date}
                {stale ? "（待更新）" : intraday ? " · 盘中快照，未定稿" : " · 收盘条件"}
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
            <span className="screen-meta">{status ? "尚无最新筛选结果" : "正在检查筛选状态…"}</span>
          )}
        </div>
        <div className="screen-bar-acts">
          <button className="refresh-btn" onClick={reload} disabled={loading}>
            <RefreshCw className={loading ? "spin" : ""} />
            更新结果
          </button>
          <button className="primary-btn" onClick={scan} disabled={loading}>
            <Activity className={loading ? "spin" : ""} />
            {loading ? "扫描中…" : "扫描全市场"}
          </button>
        </div>
      </div>

      <div className="screen-freshness" role="status">
        {data && !data.screen_mode && <strong>服务端尚未返回盘中模式标记，请部署最新后端后重扫；当前名单不能作为实时筛选结果。</strong>}
        {data && data.screen_rule_version !== "severe-next-session-v2" && <strong>当前结果为旧过滤口径，请同步服务端并重新扫描；旧剔除名单不能按本版严重异动规则解读。</strong>}
        <span>{intraday ? "本次为盘中预筛：用今日快照重算涨幅、均线及当前封板状态；条件会随行情变化，不代表收盘确认。" : "当前为收盘条件。交易日盘中自动切换预筛，点击重新扫描会重算名单，不只是刷新现价。"}</span>
        {data?.quote_time_start && <span>筛选源时间：{data.quote_time_start} ～ {data.quote_time_end}（北京时间）</span>}
        {data?.live_coverage && <span>有效报价 {data.live_coverage.received}/{data.live_coverage.requested}；候选计算 {data.live_coverage.calculated}/{data.live_coverage.candidates}，缺数据不入选。</span>}
        {intraday && <span>盘中不会写入收盘缓存或验证历史胜率；AI精选仍展示盘后批次。下方历史回测不代表盘中胜率。板块站位来自板块快照推算，可能有源延迟。</span>}
        {data?.generated_at && <span>结果生成：{data.generated_at}</span>}
        {liveStamp && <span>行情同步：{liveStamp}（北京时间，未取到的个股保留扫描价）</span>}
        {status?.trade_date && <span>最新可筛选交易日：{status.trade_date}</span>}
        {checkedAt && <span>状态检查：{new Date(checkedAt).toLocaleTimeString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" })}（北京时间）</span>}
      </div>
      {stale && (
        <div className="alert-note alert-note-flush screen-stale">
          <AlertTriangle />
          <span>最新可筛选交易日已到 {status?.trade_date}，{data ? "下方仍是 " + data.trade_date + " 的旧名单" : "已有名单已过期"}。{loading ? "正在自动更新，请稍候。" : "自动更新未完成时，可点击「扫描全市场」重试。"}</span>
        </div>
      )}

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
            盘中使用30秒独立缓存；收盘结果按交易日保存。点击重新扫描会绕过缓存重新计算。
          </p>
        </div>
      )}

      {loading && !data && (
        <div className="empty-block" style={{ padding: "40px 20px" }}>
          <p className="empty-copy">正在扫描全市场行情与板块序列，请保持页面打开…</p>
          <p className="data-note" style={{ marginTop: 14 }}>
            已等待 <b>{elapsed}s</b>。首次扫描约 40 秒（约 5500 只个股 + 板块序列），
            耗时受行情与板块源响应影响；盘中快照可能仍有源延迟，重新扫描不会复用昨日名单。
          </p>
          <p className="data-note" style={{ marginTop: 8 }}>
            扫描过程中可以切到其他页面或别的标签，后端仍在继续。
          </p>
        </div>
      )}

      {data && (
        <>
          <p className="watch-intro">
            五套分组：①三条件（板块）= 涨停 + 回调≤10% + 板块不破 10 日线；
            ②合并池 = 二条件（封板，5 日涨幅&gt;30% + T 日封板）∪ 三条件（封板连板，+连板≥2）
            ∪ 四条件（加速封板，+开盘涨幅&gt;3%、偏离 5 日线 15~20%）∪ 三条件（强势加速，当日涨停 + 5 日涨幅&gt;30% + 偏离 5 日线≥15%），
            四口径并集去重，行内标注命中哪几个口径 —— 这四个口径不再单列；
            ③稳定A = 连板≥4 + 股价≥10 元 + 大盘上涨家数≥40%（可执行，不要求封板）；
            ④稳定B = 连板≥3 + 5 日涨幅≥40% + 股价≥10 元（可执行，不要求封板）；
            ⑤板块参考。
          </p>

          <div className="watch-layout">
            <div className="watch-panel">
              <div className="watch-head">
                <div>
                  <div className="lbl">筛选结果</div>
                  <h2>
                    五套分组 · 方案一（板块）<em>{picks?.count ?? 0}</em> 只
                  </h2>
                </div>
                <span className="cnt">{picks?.count ?? 0}</span>
                <div className="acts">
                  <button
                    className="ghost-btn"
                    onClick={() =>
                      setOpen(anyOpen ? {} : Object.fromEntries(GROUP_IDS.map((id) => [id, true])))
                    }
                  >
                    {anyOpen ? "收起全部" : "展开全部"}
                  </button>
                  {liveStamp && (
                    <span className="page-head-time" title="入选名单的现价/涨跌幅已叠加实时行情">
                      行情 {liveStamp} 同步
                    </span>
                  )}
                  <span className="page-head-time">生成于 {data.generated_at || "—"}</span>
                </div>
              </div>

              <Funnel steps={[
                    { key: "universe", label: "全市场", value: data.funnel?.universe ?? 0, note: "沪深 A 股" },
                    { key: "limit_up", label: "① 五日内涨停", value: data.funnel?.limit_up ?? 0, note: "近 5 个交易日出现过涨停" },
                    { key: "pullback", label: "② 三日回调 ≤ 10%", value: data.funnel?.pullback ?? 0, note: "累计跌幅不超过 10%" },
                    { key: "board_hold", label: "③ 板块不破 10 日线", value: data.funnel?.board_hold ?? 0, note: "所属板块连续 3 日收在 10 日线上方" },
                  ]} noBoard={data.funnel?.no_board ?? 0} />

              <div className="watch-rule">
                <span>
                  <b>五套分组</b> · 方案一（三条件）：涨停 + 回调 + 所属板块不破 10 日线；
                  方案二（合并池）：以下四个封板/加速口径的命中结果并集去重，同一只股票只出现一次并标注命中了哪几个口径
                  ——（a）二条件 · 封板：① 近 5 日累计涨幅 &gt; 30% ② T 日收盘封板（收盘价 = 当日最高价）；
                  （b）三条件 · 封板连板：二条件 + 连板数 ≥ 2；
                  （c）四条件 · 加速封板：开盘涨幅 &gt; 3% + 5 日涨幅 &gt; 30% + 连板 ≥ 2 + 偏离 5 日均线 15%~20% + T 日收盘封板（回测封板率 89%、次日胜率 66.9%）；
                  （d）三条件 · 强势加速：① 当日涨停（T-0）② 近 5 个交易日累计涨幅 &gt; 30% ③ 收盘价偏离 5 日均线 ≥ 15%（= 收盘 / 最近 5 日收盘均价 − 1）；
                  合并池回测：并集 343 只，T 日收盘买 → T+1 收盘卖 63.6% / +2.77%；
                  方案三（稳定A）：筛选日涨停 + 5 日涨幅&gt;30% + 偏离 5 日线 15~20% + 连板≥4 + 股价≥10 元
                  + 当日全市场上涨家数≥40%（回测 n=91、胜率 70.3%、均 +4.04%、最大回撤 -17.6%，T 日开盘价买入可成交）；
                  方案四（稳定B）：基础池 + 连板≥3 + 5 日涨幅≥40% + 股价≥10 元
                  （回测 n=171、胜率 66.7%、均 +3.41%、最大回撤 -37.9%）；
                  ① 涨停按东财涨停池判定；方案一的回调 = 近 3 日累计涨跌幅 ≥ −10%。
                  封板/加速类方案（合并池里的 a/b/c）是「当日涨停打板」口径，收益来自封板资金的隔夜溢价，
                  次日大概率高开、开盘往往买不到封板价，请按打板逻辑执行；稳定A/B 不要求封板，
                  T 日开盘价即可买入、T+1 收盘卖出，是可落地的口径。
                  ST 与停牌股按原样保留，不做剔除。条件缺失数据一律「不入选」而不是放行。
                </span>
              </div>

              {/* 方案二（2026-11-25）：合并池 · 四口径并集去重
                  二条件·强势封板 / 三条件·封板连板 / 四条件·加速封板 / 三条件·强势加速
                  这四个口径只在合并池里展示，不再各自单列成组。 */}
              <Group
                id="merged"
                name={picksMerged?.label || "合并池 · 四口径并集"}
                hint={picksMerged?.hint || "二条件强势封板 ∪ 三条件封板连板 ∪ 四条件加速封板 ∪ 三条件强势加速（去重）"}
                count={picksMerged?.count ?? 0}
                open={!!open.merged}
                onToggle={() => toggle("merged")}
                preview={(picksMerged?.items || []).map((s) => s.name)}
              >
                <Funnel steps={[
                  { key: "mg1", label: "二条件 · 强势封板", value: data.funnel?.merged_dual ?? 0, note: "5日涨幅>30% + T日收盘封板" },
                  { key: "mg2", label: "三条件 · 封板连板", value: data.funnel?.merged_triple ?? 0, note: "上式 + 连板≥2（与二条件重叠，不是相加）" },
                  { key: "mg3", label: "四条件 · 加速封板", value: data.funnel?.merged_combo ?? 0, note: "开盘>3% + 5日>30% + 连板≥2 + 偏离15~20% + 封板" },
                  { key: "mg4", label: "三条件 · 强势加速", value: data.funnel?.merged_week ?? 0, note: "当日涨停 + 5日>30% + 偏离≥15%" },
                  { key: "mg5", label: "并集去重后（剔除严重异动前）", value: data.funnel?.merged_union ?? 0, note: `其中只命中 1 个口径的 ${data.funnel?.merged_overlap ?? 0} 只；再经严重异动过滤剔除 ${data.funnel?.anomaly_excluded ?? 0} 只，最终 ${picksMerged?.count ?? 0} 只` },
                ]} />
                <p className="data-note" style={{ marginBottom: 10 }}>
                  把四个封板/加速口径合并成一张表，<b>同一只股票只出现一次</b>，「命中口径」列标注它同时命中了哪几个方案，
                  并按命中个数排序（4 个全中的排最前，共振最强）。
                  回测（2026-09-01~11-23 共 54 个交易日）：四口径分别 341 / 287 / 159 / 270 只，
                  <b>并集去重 343 只</b>，T 日收盘买 → T+1 收盘卖 胜率 <b>63.6%</b> / 均 <b>+2.77%</b> / 中位 +3.52%（p&lt;0.0001）。
                  与单池一样，63.6% 是「收盘价口径」的理论强度，实盘要在 T 日封板前买入才拿得到；
                  次日开盘追买只有 54.3%/+0.80%，T+2 收盘卖转负 45.2%/−0.40%。
                  上方仅剔除明日上涨达到阈值后新增的严重异动累计风险股，普通异动不剔除；触发涨幅和假设见下方分组。
                </p>
                <PickTable items={withLivePrice(picksMerged?.items || [], live.quotes)} merged />
              </Group>

              {(picksAnomaly?.count ?? 0) > 0 && (
                <Group
                  id="anomaly"
                  name={picksAnomaly?.label || "已剔除 · 严重异动风险"}
                  hint={picksAnomaly?.hint || "仅过滤明日上涨达到阈值后新增的严重异动风险，普通异动不剔除"}
                  count={picksAnomaly?.count ?? 0}
                  open={!!open.anomaly}
                  onToggle={() => toggle("anomaly")}
                  preview={(picksAnomaly?.items || []).map((s) => s.name)}
                >
                  <Funnel steps={[
                    { key: "an1", label: "本可入池（合并池）", value: data.funnel?.merged_union ?? 0, note: "剔除前的合并池规模" },
                    { key: "an3", label: "明日新增严重异动风险", value: data.funnel?.anomaly_forecast ?? 0, note: "正触发涨幅在涨停范围内；普通异动不剔除" },
                    { key: "an4", label: "剔除后仍保留", value: picksMerged?.count ?? 0, note: "这就是上方合并池的最终名单" },
                  ]} />
                  <p className="data-note" style={{ marginBottom: 10 }}>
                    仅剔除明日正涨幅在涨停范围内即可新触发严重异动累计线的股票，普通异动、今日已达线不据此剔除。
                    用股票区间涨幅减去对应基准指数区间涨幅，明日窗口滚动重算；基准指数明日涨跌暂按0%估算，展示触发涨幅和收盘价。
                    次数型严重异动需要公告及重置日期，目前未接入，不用普通异动次数猜测；缺数据或近期重置不明时保留并标为待核验。
                  </p>
                  <PickTable items={withLivePrice(picksAnomaly?.items || [], live.quotes)} anomaly />
                </Group>
              )}

              <Group
                id="ai"
                name="AI 精选 · 次日验证"
                hint="从可执行口径的条件池里选 5 只次日买入候选，自动入自选并逐日对账（合并池只是四口径的并集视图，不重复进池）"
                count={aiCount}
                open={!!open.ai}
                onToggle={() => toggle("ai")}
              >
                {/* key 跟着扫描产物走：重扫后重挂载重读，验证对账与清理通知都能及时出现 */}
                <AiPicksPanel key={intraday ? "closed-ai" : data?.generated_at || "init"} onCount={setAiCount} intraday={intraday} />
              </Group>

              {/* 方案三（2026-11-25）：稳定A · 高胜率低回撤（可执行，不要求封板） */}
              <Group
                id="stable_a"
                name={picksStableA?.label || "稳定A · 连板≥4+中价+大盘不弱"}
                hint={picksStableA?.hint || "筛选日涨停 · 5日涨幅>30% · 偏离5日线15~20% · 连板≥4 · 股价≥10元 · 当日大盘上涨家数≥40%"}
                count={picksStableA?.count ?? 0}
                open={!!open.stable_a}
                onToggle={() => toggle("stable_a")}
                preview={(picksStableA?.items || []).map((s) => s.name)}
              >
                <Funnel steps={[
                  { key: "sa0", label: "全市场", value: data.funnel?.universe ?? 0, note: "沪深 A 股" },
                  { key: "sa1", label: "筛选日涨停", value: data.funnel?.stable_today ?? 0, note: "当日涨停（T-0）" },
                  { key: "sa2", label: "基础池", value: data.funnel?.stable_base ?? 0, note: "5日涨幅>30% + 连板≥2 + 偏离5日线15~20%" },
                  { key: "sa3", label: "连板≥4 且 股价≥10元", value: data.funnel?.stable_a_pool ?? 0, note: "高连板 + 中价（10 元以下是最差群体）" },
                  { key: "sa4", label: "大盘上涨家数≥40%", value: data.funnel?.stable_a ?? 0, note: `当日全市场上涨家数占比 ${data.funnel?.stable_breadth != null ? data.funnel.stable_breadth.toFixed(1) : "—"}%；不足 40% 时本方案空仓` },
                ]} />
                <p className="data-note" style={{ marginBottom: 10 }}>
                  可执行口径（<b>不要求封板</b>）：T-1 收盘即可筛出，T 日开盘价买入、T+1 收盘卖出，100% 能成交。
                  回测（去前视）：n=<b>91</b> / 59 天 / 逐笔胜率 <b>70.3%</b> / 均 <b>+4.04%</b> / 中位 +4.63% / 最大回撤 <b>-17.6%</b>，
                  p=0.0001，前段 73.3% / 后段 67.4%。日均仅约 1.6 只，大盘弱（上涨家数&lt;40%）时直接空仓。
                </p>
                <PickTable items={withLivePrice(picksStableA?.items || [], live.quotes)} week />
              </Group>

              {/* 方案四（2026-11-25）：稳定B · 宽口径（可执行，不要求封板） */}
              <Group
                id="stable_b"
                name={picksStableB?.label || "稳定B · 连板≥3+5日≥40%+中价"}
                hint={picksStableB?.hint || "筛选日涨停 · 5日涨幅>30% · 偏离5日线15~20% · 连板≥3 · 5日涨幅≥40% · 股价≥10元"}
                count={picksStableB?.count ?? 0}
                open={!!open.stable_b}
                onToggle={() => toggle("stable_b")}
                preview={(picksStableB?.items || []).map((s) => s.name)}
              >
                <Funnel steps={[
                  { key: "sb0", label: "全市场", value: data.funnel?.universe ?? 0, note: "沪深 A 股" },
                  { key: "sb1", label: "筛选日涨停", value: data.funnel?.stable_today ?? 0, note: "当日涨停（T-0）" },
                  { key: "sb2", label: "基础池", value: data.funnel?.stable_base ?? 0, note: "5日涨幅>30% + 连板≥2 + 偏离5日线15~20%" },
                  { key: "sb3", label: "稳定B 最终", value: data.funnel?.stable_b ?? 0, note: "再要求 连板≥3 + 5日涨幅≥40% + 股价≥10元" },
                ]} />
                <p className="data-note" style={{ marginBottom: 10 }}>
                  可执行口径（<b>不要求封板</b>）：T 日开盘价买入、T+1 收盘卖出。回测（去前视）：n=<b>171</b> / 114 天 /
                  逐笔胜率 <b>66.7%</b> / 均 <b>+3.41%</b> / 中位 +4.55% / 最大回撤 -37.9%。样本比稳定A 多、信号更密，但回撤更大。
                </p>
                <PickTable items={withLivePrice(picksStableB?.items || [], live.quotes)} week />
              </Group>

              <Group
                id="picks"
                name={picks?.label || "同时满足三条件"}
                hint={picks?.hint || ""}
                count={picks?.count ?? 0}
                open={!!open.picks}
                onToggle={() => toggle("picks")}
                preview={(picks?.items || []).map((s) => s.name)}
              >
                <PickTable
                  items={withLivePrice(picks?.items || [], live.quotes)}
                  emptyHint={
                    (data.picks_live_broken?.count ?? 0) > 0
                      ? `截至昨收有 ${data.picks_live_broken?.count} 只同时满足三条件，但所属板块今天全部跌破 10 日线 —— 见下方「板块盘中已破位」，条件 ③ 已不成立。`
                      : undefined
                  }
                />
              </Group>


              {/* 板块当日已破位的那批：不删，单独挂出来提醒。
                  盘后口径下它们确实符合三条件，但今天板块已经跌到 10 日线下方。 */}
              {(data.picks_live_broken?.count ?? 0) > 0 && (
                <Group
                  id="broken"
                  name={data.picks_live_broken?.label || "板块盘中已破位"}
                  hint="截至昨收符合三条件，但所属板块今天已跌破 10 日线"
                  count={data.picks_live_broken?.count ?? 0}
                  warn
                  open={!!open.broken}
                  onToggle={() => toggle("broken")}
                  preview={(data.picks_live_broken?.items || []).map((s) => s.name)}
                >
                  <PickTable items={withLivePrice(brokenPicks || [], live.quotes)} live />
                </Group>
              )}

              <Group
                id="boards"
                name={boards?.label || "板块参考"}
                hint={boards?.hint || ""}
                count={boards?.count ?? 0}
                open={!!open.boards}
                onToggle={() => toggle("boards")}
                preview={(boards?.items || []).map((b) => b.name)}
              >
                <BoardTable items={boards?.items || []} />
              </Group>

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
