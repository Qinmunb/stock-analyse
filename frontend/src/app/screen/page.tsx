"use client";

import { useMemo, useState } from "react";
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

function PickTable({
  items,
  live = false,
  week = false,
  emptyHint,
}: {
  items: WatchPick[];
  live?: boolean;
  /** 方案三专用：把「② 3 日」列换成「② 周涨跌」，并追加「成交额」列 */
  week?: boolean;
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

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>证券</th>
            <th className="ta-r">现价</th>
            <th className="ta-r">当日</th>
            <th className="ta-r">① 涨停</th>
            <th className="ta-r">{week ? "② 周涨跌" : "② 3 日"}</th>
            <th className="ta-r">所属板块</th>
            <th className="ta-r">{live ? "板块当日" : "板块站位"}</th>
            {week && <th className="ta-r">成交额</th>}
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
              <td
                className={`num ta-r ${tone(week ? s.change_5d : s.change_3d)}`}
                data-label={week ? "② 周涨跌" : "② 3 日"}
              >
                {fmtPct(week ? s.change_5d : s.change_3d)}
              </td>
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
              {week && (
                <td className="num ta-r" data-label="成交额">
                  {s.amount ? fmtAmount(s.amount) : "—"}
                </td>
              )}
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
  const { data, status, loading, error, scan, reload } = useWatchlist();

  const picks = data?.picks;
  const picksMa5 = data?.picks_ma5;
  const picksWeek = data?.picks_week;
  const boards = data?.board_ref;
  const brokenPicks = data?.picks_live_broken?.items;

  // 全部入选代码去重后批量补实时报价（含盘中已破位组）
  const pickCodes = useMemo(() => {
    const codes = new Set<string>();
    const collect = (items?: { code: string }[]) => items?.forEach((s) => s.code && codes.add(s.code));
    collect(picks?.items);
    collect(picksMa5?.items);
    collect(picksWeek?.items);
    collect(brokenPicks);
    return [...codes];
  }, [picks, picksMa5, picksWeek, brokenPicks]);
  const live = useLiveQuotes(pickCodes);
  const liveStamp = live.syncedAt
    ? new Date(live.syncedAt).toLocaleTimeString("zh-CN", { hour12: false })
    : "";

  // 折叠状态：口径组默认全收起，先给一屏总览；AI 精选默认展开（这页的主动作）
  const [open, setOpen] = useState<Record<string, boolean>>({ ai: true });
  const toggle = (id: string) => setOpen((cur) => ({ ...cur, [id]: !cur[id] }));
  const GROUP_IDS = ["ai", "picks", "ma5", "week", "broken", "boards"];
  const anyOpen = GROUP_IDS.some((id) => open[id]);
  // AI 精选组头上的数量由面板回传（批次可能还不存在，不能写死 5）
  const [aiCount, setAiCount] = useState(0);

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
            三套口径并存：①三条件 = 涨停 + 回调≤10% + 板块不破 10 日线；②四条件 = 涨停 + 回调≤10% + 3 日不破 5 日线 + 现价≤20 元；
            ③六条件 = 涨停 + 周涨幅≤+30% + 周跌幅≤15% + 板块在 10 日线上 + 现价&lt;15 元 + 成交额&gt;5 亿。
          </p>

          <div className="watch-layout">
            <div className="watch-panel">
              <div className="watch-head">
                <div>
                  <div className="lbl">筛选结果</div>
                  <h2>
                    三条件（板块口径）<em>{picks?.count ?? 0}</em> 只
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
                  <b>三套口径</b> · 方案一（三条件）：涨停 + 回调 + 所属板块不破 10 日线；
                  方案二（四条件）：涨停 + 回调 + 近 3 日收盘不破当日 5 日均线 + 现价 ≤ 20 元；
                  方案三（六条件）：① 五日内涨停 ② 近一周累计涨幅不超过 +30% ③ 近一周累计跌幅不超过 15%
                  ④ 所属板块运行在 10 日线上方 ⑤ 现价 &lt; 15 元 ⑥ 近日成交额 &gt; 5 亿元。
                  ① 涨停按东财涨停池判定；② 回调 = 近 3 日累计涨跌幅 ≥ −10%。
                  ST 与停牌股按原样保留，不做剔除。条件缺失数据一律「不入选」而不是放行。
                </span>
              </div>

              <Group
                id="ai"
                name="AI 精选 · 次日验证"
                hint="从三套口径的条件池里选 5 只次日买入候选，自动入自选并逐日对账"
                count={aiCount}
                open={!!open.ai}
                onToggle={() => toggle("ai")}
              >
                {/* key 跟着扫描产物走：重扫后重挂载重读，验证对账与清理通知都能及时出现 */}
                <AiPicksPanel key={data?.generated_at || "init"} onCount={setAiCount} />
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

              {/* 方案二（2026-10-25 新增）：四条件 · 均线低价口径 */}
              <Group
                id="ma5"
                name={picksMa5?.label || "四条件 · 均线低价口径"}
                hint={picksMa5?.hint || "涨停 + 回调 + 3 日不破 5 日线 + 现价 ≤20 元"}
                count={picksMa5?.count ?? 0}
                open={!!open.ma5}
                onToggle={() => toggle("ma5")}
                preview={(picksMa5?.items || []).map((s) => s.name)}
              >
                <Funnel steps={[
                  { key: "m1", label: "① 五日内涨停", value: data.funnel?.limit_up ?? 0, note: "与方案一共用" },
                  { key: "m2", label: "② 三日回调 ≤ 10%", value: data.funnel?.pullback ?? 0, note: "与方案一共用" },
                  { key: "m3", label: "③ 三日不破 5 日线", value: data.funnel?.ma5_hold ?? 0, note: "收盘都 ≥ 当日 5 日均线" },
                  { key: "m4", label: "④ 现价 ≤ 20 元", value: data.funnel?.price_cap ?? 0, note: "低价股口径" },
                ]} />
                <PickTable items={withLivePrice(picksMa5?.items || [], live.quotes)} />
              </Group>

              {/* 方案三（2026-10-28 新增）：六条件 · 周涨幅温和口径 */}
              <Group
                id="week"
                name={picksWeek?.label || "六条件 · 周涨幅温和口径"}
                hint={
                  picksWeek?.hint || "涨停 + 周涨幅≤+30% + 周跌幅≤15% + 板块在 10 日线上 + 现价<15 元 + 成交额>5 亿"
                }
                count={picksWeek?.count ?? 0}
                open={!!open.week}
                onToggle={() => toggle("week")}
                preview={(picksWeek?.items || []).map((s) => s.name)}
              >
                <Funnel steps={[
                  { key: "w0", label: "全市场", value: data.funnel?.universe ?? 0, note: "沪深 A 股" },
                  { key: "w1", label: "① 五日内涨停", value: data.funnel?.limit_up ?? 0, note: "与方案一/二共用" },
                  { key: "w2", label: "②③ 周涨幅 -15%~+30%", value: data.funnel?.week_band ?? 0, note: "近 5 个交易日累计涨跌幅落在区间内" },
                  { key: "w3", label: "④ 板块在 10 日线上", value: data.funnel?.week_board ?? 0, note: "与方案一同一判定（截至昨收）" },
                  { key: "w4", label: "⑤ 现价 < 15 元", value: data.funnel?.week_price ?? 0, note: "严格小于" },
                  { key: "w5", label: "⑥ 成交额 > 5 亿", value: data.funnel?.week_amount ?? 0, note: "近日 = 快照最新交易日" },
                ]} />
                <PickTable items={withLivePrice(picksWeek?.items || [], live.quotes)} week />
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
