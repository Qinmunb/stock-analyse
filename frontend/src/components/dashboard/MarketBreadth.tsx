"use client";

import { Activity, Flame, Gauge, RefreshCw } from "lucide-react";
import type { MarketOverview } from "@/types";
import { PHASE_LABEL, fmtAmount, isStaleTradingData, upRatioOf, type MarketPhase } from "@/lib/market";

interface Props {
  overview: MarketOverview | null;
  loading?: boolean;
  refreshing?: boolean;
  phase: MarketPhase;
  onRefresh?: () => void;
}

// 涨跌分布按强弱排序展示（后端返回的是中文键）
const BUCKET_ORDER = [
  "涨停附近(>=7%)",
  "大涨(5~7%)",
  "上涨(2~5%)",
  "小涨(0~2%)",
  "平盘",
  "小跌(-2~0%)",
  "下跌(-5~-2%)",
  "大跌(-7~-5%)",
  "跌停附近(<=-7%)",
];

function toneOf(bucket: string): string {
  if (bucket === "平盘") return "flat";
  return bucket.includes("涨") && !bucket.includes("跌") ? "up" : "down";
}

export default function MarketBreadth({ overview, loading, refreshing, phase, onRefresh }: Props) {
  const breadth = overview?.breadth ?? null;
  const emotion = overview?.emotion ?? null;

  // 两市成交额 = 上证 + 深证
  const turnover = (overview?.indices ?? [])
    .filter((i) => i.code === "sh000001" || i.code === "sz399001")
    .reduce((sum, i) => sum + (i.amount ?? 0), 0);

  const up = breadth?.up ?? 0;
  const down = breadth?.down ?? 0;
  const upRatio = upRatioOf(up, down);
  const tone = upRatio >= 50 ? "up" : "down";

  const buckets = breadth?.buckets ?? {};
  const maxBucket = Math.max(1, ...Object.values(buckets));

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>市场宽度与情绪</h2>
          <p>涨跌家数、涨跌分布与封板质量，用于判断指数涨跌的“真实度”</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`phase-chip ${phase === "trading" ? "live" : ""}`}>
            <Activity className="h-3.5 w-3.5" />
            {PHASE_LABEL[phase]}
          </span>
          {onRefresh && (
            <button
              type="button"
              className="refresh-btn"
              onClick={onRefresh}
              disabled={refreshing}
              title="立即刷新市场宽度"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "spin" : ""}`} />
              刷新
            </button>
          )}
        </div>
      </div>

      {loading && !breadth ? (
        <div className="p-5 empty-copy">正在读取市场宽度…</div>
      ) : !breadth ? (
        <div className="p-5 empty-copy">
          市场宽度数据暂不可用（需要后端行情数据源在线）。指数与板块榜单仍可独立查看。
        </div>
      ) : (
        <div className="breadth-body">
          {/* 涨跌家数条 */}
          <div className="breadth-headline">
            <div>
              <div className="breadth-label">上涨家数</div>
              <div className="breadth-up num">{up}</div>
            </div>
            <div className="breadth-ratio">
              <span className={`num ${tone}`}>{upRatio.toFixed(1)}%</span>
              <small>上涨占比</small>
            </div>
            <div className="text-right">
              <div className="breadth-label">下跌家数</div>
              <div className="breadth-down num">{down}</div>
            </div>
          </div>

          <div className="breadth-bar" role="img" aria-label={`上涨 ${up} 家，下跌 ${down} 家，平盘 ${breadth.flat} 家`}>
            <span className="seg-up" style={{ width: `${upRatio}%` }} />
            <span className="seg-flat" />
            <span className="seg-down" style={{ width: `${100 - upRatio}%` }} />
          </div>

          <ul className="breadth-facts">
            <li>
              <span>平盘</span>
              <b className="num flat">{breadth.flat}</b>
            </li>
            <li>
              <span>停牌</span>
              <b className="num flat">{breadth.suspended}</b>
            </li>
            <li>
              <span>两市成交</span>
              <b className="num">{turnover ? fmtAmount(turnover) : "—"}</b>
            </li>
            <li>
              <span>覆盖样本</span>
              <b className="num">
                {breadth.scanned}
                <small className="text-ink-faint">/{breadth.total}</small>
              </b>
            </li>
          </ul>

          {!breadth.complete && (
            <p className="data-note">
              注：{breadth.failed_pages} 个分页抓取失败，以上为近似值。
            </p>
          )}

          {/* 情绪温度 */}
          {emotion && (
            <div className="temp-block">
              <div className="sub-head">
                <Flame className="h-4 w-4 text-amber" />
                <span>情绪温度</span>
                {emotion.trade_date && <small className="text-ink-faint">交易日 {emotion.trade_date}</small>}
              </div>
              <div className="temp-grid">
                <div className="temp-cell">
                  <div className="temp-value up num">{emotion.limit_up ?? "—"}</div>
                  <div className="temp-label">涨停</div>
                </div>
                <div className="temp-cell">
                  <div className="temp-value down num">{emotion.limit_down ?? "—"}</div>
                  <div className="temp-label">跌停</div>
                </div>
                <div className="temp-cell">
                  <div className="temp-value num">{emotion.broken ?? "—"}</div>
                  <div className="temp-label">炸板</div>
                </div>
                <div className="temp-cell">
                  <div className="temp-value num">
                    {emotion.broken_ratio !== null && emotion.broken_ratio !== undefined
                      ? `${emotion.broken_ratio}%`
                      : "—"}
                  </div>
                  <div className="temp-label">炸板率</div>
                </div>
              </div>
              <p className="data-note">
                炸板率高说明封板不牢、追高意愿不足；涨停家数多且炸板率低，短线情绪才算真正回暖。
              </p>
            </div>
          )}

          {/* 涨跌分布 */}
          <div className="dist-block">
            <div className="sub-head">
              <Gauge className="h-4 w-4 text-blue" />
              <span>涨跌分布</span>
            </div>
            <ul className="dist-list">
              {BUCKET_ORDER.filter((b) => buckets[b] !== undefined).map((bucket) => {
                const count = buckets[bucket] ?? 0;
                return (
                  <li key={bucket}>
                    <span className="dist-label">{bucket}</span>
                    <span className="dist-track">
                      <span
                        className={`dist-fill ${toneOf(bucket)}`}
                        style={{ width: `${(count / maxBucket) * 100}%` }}
                      />
                    </span>
                    <b className="dist-count num">{count}</b>
                  </li>
                );
              })}
            </ul>
          </div>

          <p className="data-note">
            数据时间 <b className="num">{overview?.as_of || "—"}</b>
            {isStaleTradingData(overview?.as_of) && <b className="data-warn">（非当日行情，为最近交易日收盘数据）</b>}
            {overview?.sources?.length ? ` · 来源：${overview.sources.filter((s) => s.ok).map((s) => s.name).join("、")}` : ""}
          </p>
        </div>
      )}
    </section>
  );
}
