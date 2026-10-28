"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import type { AlertResponse } from "@/types/watch-alerts";
import { buildDailyReview } from "@/lib/trading-desk";
import { fmtPct, tone } from "@/lib/market";

export default function ReviewPage() {
  const { overview, loading: marketLoading, refreshing, refresh } = useMarketOverview();
  const [alerts, setAlerts] = useState<AlertResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/watchlist/alerts", { cache: "no-store" });
      const json = (await res.json()) as AlertResponse;
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setAlerts(json);
      setError(json.error ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "复盘读取失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const review = useMemo(
    () =>
      buildDailyReview({
        overview,
        rows: (alerts?.items ?? []).map((item) => ({
          code: item.code,
          name: item.quote_name || item.name,
          change_pct: item.change_pct,
          triggers: item.triggers,
          kline_available: item.kline_available,
        })),
      }),
    [alerts, overview]
  );

  const busy = loading || marketLoading;

  return (
    <div className="page-wrap">
      <section className="page-head">
        <div>
          <div className="kicker">Review · 收盘复盘</div>
          <h1>
            收盘后，<em>把今天看明白</em>。
          </h1>
          <p className="page-sub">
            只看自选，不横比全市场；复盘结论只用于形成明天的观察清单。
          </p>
        </div>
        <div className="brief-actions">
          <button type="button" className="refresh-btn" onClick={() => void load()} disabled={busy}>
            <RefreshCw className={busy ? "spin" : ""} />
            刷新复盘
          </button>
          <button type="button" className="ghost-btn" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={refreshing ? "spin" : ""} />
            刷新行情
          </button>
        </div>
      </section>

      {error && (
        <div className="alert-note alert-note-flush">
          <AlertTriangle />
          <span>{error}</span>
        </div>
      )}

      <section className="panel review-summary">
        <div className="panel-header">
          <div>
            <h2>今日结论</h2>
            <p>{review.summary}</p>
          </div>
        </div>
        <div className="review-stats">
          {review.stats.map((stat) => (
            <div key={stat.label} className="review-stat">
              <span>{stat.label}</span>
              <b className={`num ${stat.tone ?? ""}`}>{stat.value}</b>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>自选逐只复盘</h2>
            <p>触发项按当日行情与均线计算；K 线缺失时明确标注，不推断。</p>
          </div>
        </div>
        {review.rows.length === 0 ? (
          <div className="panel-body">
            <p className="empty-copy">自选为空，暂无复盘对象。</p>
          </div>
        ) : (
          <div className="review-table-wrap">
            <table className="review-table">
              <thead>
                <tr>
                  <th>证券</th>
                  <th className="ta-r">当日</th>
                  <th>触发</th>
                  <th>复盘备注</th>
                </tr>
              </thead>
              <tbody>
                {review.rows.map((row) => (
                  <tr key={row.code}>
                    <td>
                      <b>{row.name}</b>
                      <small>{row.code}</small>
                    </td>
                    <td className={`num ta-r ${tone(row.change_pct)}`}>{fmtPct(row.change_pct)}</td>
                    <td>{row.triggered.length ? row.triggered.map((t) => t.label).join(" · ") : "—"}</td>
                    <td>{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>明天先看什么</h2>
            <p>由今日自选表现与数据完整性生成，不构成投资建议。</p>
          </div>
        </div>
        <ul className="review-tomorrow">
          {review.tomorrow.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      </section>

      <div className="next-strip">
        <Link href="/brief" className="next-card">
          <span className="next-k">Brief · 简报</span>
          <b>回到盘前简报</b>
          <span>明日开盘前再看一页</span>
        </Link>
        <Link href="/alerts" className="next-card">
          <span className="next-k">Alerts · 预警</span>
          <b>调整预警规则</b>
          <span>按今日复盘修正阈值</span>
        </Link>
      </div>
    </div>
  );
}
