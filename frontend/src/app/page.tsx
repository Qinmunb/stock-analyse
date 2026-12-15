"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, Newspaper, Activity } from "lucide-react";
import { useNewsData } from "@/hooks/useNewsData";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import IndexTicker from "@/components/dashboard/IndexTicker";
import NewsFeed from "@/components/dashboard/NewsFeed";
import AiAnalysisPanel from "@/components/dashboard/AiAnalysisPanel";
import MobileHub from "@/components/dashboard/MobileHub";
import MastheadChart from "@/components/dashboard/MastheadChart";
import { PHASE_LABEL, timeOnly } from "@/lib/market";

function BackendStatus() {
  const [ok, setOk] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => setOk(r.ok))
      .catch(() => setOk(false));
  }, []);

  if (ok === null)
    return (
      <>
        <span className="data-pulse" />
        检测中
      </>
    );
  return (
    <>
      <span className="data-pulse" />
      {ok ? "服务在线" : "服务未连接"}
    </>
  );
}

/**
 * 盘前简报页 —— 只回答一个问题：今天开盘前什么在驱动市场。
 *
 * 2026-10-24 瘦身：原来一页塞了 7 大块（快报/结论/宽度/板块/涨跌榜/
 * 自选卡/数据源），手机上要滑六屏，臃肿。现在按决策阶段划分页面职责：
 *   本页（盘前）  = 证据（快报）→ 结论（AI 研判 + 风险确认）；
 *   /sectors（盘中）= 宽度、板块、资金流、涨跌榜；
 *   /watchlist（盘后）= 自选与筛选。
 * 页尾的 next-strip 负责把「盘中 / 盘后」两个去向递给读者。
 */
export default function DashboardPage() {
  const {
    rawNews,
    analysis,
    loading,
    analyzing,
    phase,
    error,
    notice,
    fetchAndAnalyze,
  } = useNewsData();
  const {
    overview,
    loading: marketLoading,
    refreshing,
    phase: marketPhase,
    stale,
    snapshotAt,
    refresh,
  } = useMarketOverview();

  const marketAsOf = overview?.as_of || "";
  const sourcesOk = (overview?.sources ?? []).filter((s) => s.ok).length;
  const sourcesTotal = overview?.sources?.length ?? 0;

  const newsLabel = loading
    ? "拉取中…"
    : analyzing
      ? "AI 分析中…"
      : rawNews
        ? "刷新快照"
        : "获取新闻并分析";

  return (
    <div className="page-wrap">
      {/* ---------- 顶部操作条：整页唯一的入口按钮 ---------- */}
      <div className="control-strip">
        <div className="cs-left">
          <span className={`phase-chip ${marketPhase === "trading" ? "live" : ""}`}>
            <Activity />
            {PHASE_LABEL[marketPhase]}
          </span>
          <span className="cs-status">
            <BackendStatus />
          </span>
          <span className="cs-status">
            {rawNews ? `快照 ${rawNews.total_items} 条 · ${rawNews.fetch_time || "—"}` : "尚未建立新闻快照"}
          </span>
          {marketAsOf && <span className="cs-status">行情 {timeOnly(marketAsOf)}</span>}
          {stale && snapshotAt && (
            <span className="cs-status">
              行情为本地快照{" "}
              {new Date(snapshotAt).toLocaleTimeString("zh-CN", { hour12: false })} · 后端未连接
            </span>
          )}
        </div>
        <div className="cs-right">
          <button className="refresh-btn" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={refreshing ? "spin" : ""} />
            刷新行情
          </button>
          <button className="primary-btn" onClick={fetchAndAnalyze} disabled={loading || analyzing}>
            {rawNews ? <RefreshCw className={loading || analyzing ? "spin" : ""} /> : <Newspaper />}
            {newsLabel}
          </button>
        </div>
      </div>

      {/* ---------- 刊头 ---------- */}
      <section className="masthead">
        <MastheadChart />
        <div className="masthead-inner">
          <div>
            <div className="kicker">
              覃花顺 · {PHASE_LABEL[marketPhase]}
              {marketAsOf && <span className="num"> · {timeOnly(marketAsOf)}</span>}
            </div>
            <h1>
              开盘前，先看清<em>什么在驱动市场</em>。
            </h1>
          </div>
          <IndexTicker />
        </div>

        <div className="masthead-stats status-strip">
          <div className="status-cell">
            <div className="status-label">系统状态</div>
            <div className="status-value">
              <BackendStatus />
            </div>
            <div className="status-meta">
              {sourcesTotal > 0 ? `行情源 ${sourcesOk}/${sourcesTotal} 可用` : "行情源独立容错"}
            </div>
          </div>
          <div className="status-cell">
            <div className="status-label">最后更新</div>
            <div className="status-value num">{rawNews?.fetch_time || "等待拉取"}</div>
            <div className="status-meta">
              {rawNews ? `${rawNews.total_items} 条新闻` : "尚未建立新闻快照"}
              {marketAsOf ? ` · 行情 ${timeOnly(marketAsOf)}` : ""}
            </div>
          </div>
        </div>
      </section>

      {/* 移动端枢纽：涨跌宽度条 + 金刚区（≤820px 显示，桌面端 CSS 隐藏） */}
      <MobileHub overview={overview} loading={marketLoading} />

      {/* ---------- 01 快报：原始证据先上屏 ---------- */}
      <div className="section-head zone-news" id="sec-news">
        <h2>
          盘前快报 · <em>先看原始证据</em>
        </h2>
        <span className="no">01 / 快报</span>
      </div>
      <div className="bento zone-news">
        <div className="b-12 bcell">
          <NewsFeed
            rawNews={rawNews}
            analysis={analysis}
            loading={loading}
            phase={phase}
            error={error}
            onRefresh={fetchAndAnalyze}
          />
        </div>
      </div>

      {/* ---------- 02 结论：AI 归纳 + 风险确认 ---------- */}
      <div className="section-head zone-verdict" id="sec-verdict">
        <h2>
          研究结论 · <em>再看方向</em>
        </h2>
        <span className="no">02 / 结论</span>
      </div>
      <div className="bento zone-verdict">
        <div className="b-12 bcell">
          {notice && (
            <div className="alert-note" style={{ margin: "0 0 18px" }}>
              <span>{notice}</span>
            </div>
          )}
          <AiAnalysisPanel analysis={analysis} loading={analyzing} phase={phase} />
          <div className="verdict-risk">
            <div className="cell-title">
              风险确认<span className="act">RISK</span>
            </div>
            {analysis?.risk_warnings?.length ? (
              <ul className="risk-list">
                {analysis.risk_warnings.slice(0, 5).map((risk, i) => (
                  <li key={i}>{risk}</li>
                ))}
              </ul>
            ) : (
              <div className="empty-copy">
                AI 生成后，这里会列出需要核对的风险。不把「暂无风险」误读为「没有风险」。
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ---------- 去向：盘中 / 自选 / 盘后各有归处 ---------- */}
      <div className="next-strip">
        <Link href="/brief" className="next-card">
          <span className="next-k">Brief · 简报</span>
          <b>盘前一页看</b>
          <span>指数 · 宽度 · 板块 · 风险 · 打印</span>
        </Link>
        <Link href="/sectors" className="next-card">
          <span className="next-k">盘中 · Intraday</span>
          <b>板块监测与涨跌榜</b>
          <span>市场宽度 · 板块资金流 · 个股涨跌榜</span>
        </Link>
        <Link href="/watchlist" className="next-card">
          <span className="next-k">自选 · Watchlist</span>
          <b>我的自选</b>
          <span>自己的票，随时增删</span>
        </Link>
        <Link href="/alerts" className="next-card">
          <span className="next-k">Alerts · 预警</span>
          <b>自选预警</b>
          <span>均线破位 · 涨跌幅阈值</span>
        </Link>
        <Link href="/review" className="next-card">
          <span className="next-k">Review · 复盘</span>
          <b>收盘复盘</b>
          <span>自选表现 · 明日清单</span>
        </Link>
        <Link href="/screen" className="next-card">
          <span className="next-k">盘后 · After-hours</span>
          <b>多条件选股</b>
          <span>涨停 · 强势加速 · 封板 · 连板 · 加速封板 · 稳定A/B · 合并池</span>
        </Link>
      </div>

      {overview?.error && <p className="data-note data-warn">行情提示：{overview.error}</p>}
      {!overview?.error && Boolean(overview?.missing_fields?.length) && (
        <p className="data-note data-warn">
          行情提示：{overview?.missing_fields?.length} 个字段上游未提供，已按“—”展示，未按 0 处理。
        </p>
      )}
    </div>
  );
}
