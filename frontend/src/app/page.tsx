"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, Newspaper, Activity } from "lucide-react";
import { useNewsData } from "@/hooks/useNewsData";
import { useMarketOverview } from "@/hooks/useMarketOverview";
import IndexTicker from "@/components/dashboard/IndexTicker";
import NewsFeed from "@/components/dashboard/NewsFeed";
import GainersLosers from "@/components/dashboard/GainersLosers";
import AiAnalysisPanel from "@/components/dashboard/AiAnalysisPanel";
import MarketBreadth from "@/components/dashboard/MarketBreadth";
import SectorMonitor from "@/components/dashboard/SectorMonitor";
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
              盘前简报 · {PHASE_LABEL[marketPhase]}
              {marketAsOf && <span className="num"> · {timeOnly(marketAsOf)}</span>}
            </div>
            <h1>
              开盘前，先看清<em>什么在驱动市场</em>。
            </h1>
            <p className="lede">
              新闻、行情、宽度与板块强弱按决策顺序排列。AI 的每条结论都用已抓取的行情数据做过交叉验证，
              不做无依据的预测。
            </p>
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
            <div className="status-label">研判链路</div>
            <div className="status-value">快照 → 板块强弱 → 新闻验证 → 风险确认</div>
            <div className="status-meta">AI 只归纳已抓取的新闻与行情，不做无依据预测</div>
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

      {/* ---------- 01 快报：原始证据先上屏 ---------- */}
      <div className="section-head">
        <h2>
          盘前快报 · <em>先看原始证据</em>
        </h2>
        <span className="no">01 / 快报</span>
        <span className="sub">新闻先落地，AI 研判随后补上</span>
      </div>
      <div className="bento">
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

      {/* ---------- 02 结论 ---------- */}
      <div className="section-head">
        <h2>
          研究结论 · <em>再看方向</em>
        </h2>
        <span className="no">02 / 结论</span>
        <span className="sub">AI 归纳 + 市场数据交叉验证</span>
      </div>
      <div className="bento">
        <div className="b-12 bcell">
          {notice && (
            <div className="alert-note" style={{ margin: "0 0 18px" }}>
              <span>{notice}</span>
            </div>
          )}
          <AiAnalysisPanel analysis={analysis} loading={analyzing} phase={phase} />
        </div>
      </div>

      {/* ---------- 03 结构 ---------- */}
      <div className="section-head">
        <h2>
          市场切面 · <em>涨跌的真实度</em>
        </h2>
        <span className="no">03 / 结构</span>
        <span className="sub">宽度、情绪与板块强弱</span>
      </div>
      <div className="bento">
        <div className="b-5 bcell">
          <MarketBreadth
            overview={overview}
            loading={marketLoading}
            refreshing={refreshing}
            phase={marketPhase}
            onRefresh={refresh}
          />
        </div>
        <div className="b-7 bcell">
          <SectorMonitor limit={12} />
        </div>
      </div>

      {/* ---------- 04 盘面 ---------- */}
      <div className="section-head">
        <h2>
          盘面与待核对 · <em>风险优先</em>
        </h2>
        <span className="no">04 / 盘面</span>
        <span className="sub">不把「暂无风险」误读为「没有风险」</span>
      </div>
      <div className="bento">
        <div className="b-7 bcell">
          <GainersLosers />
        </div>

        <div className="b-5 bcell bcell-flush">
          <div className="stack-cells">
            <div>
              <div className="cell-title">
                自选 · 盘后筛选<span className="act">WATCHLIST</span>
              </div>
              <p className="empty-copy">
                每日盘后全市场扫描：五日内涨停过、三日内跌超 10% 的个股，以及连续两天收涨的板块。
              </p>
              <div className="card-actions">
                <Link href="/watchlist" className="primary-btn">
                  打开自选
                </Link>
                <Link href="/sectors" className="ghost-btn">
                  板块监测
                </Link>
              </div>
            </div>

            <div>
              <div className="cell-title">
                风险确认<span className="act">RISK</span>
              </div>
              {analysis?.risk_warnings?.length ? (
                <ul className="risk-list bcell-flush">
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

            <div>
              <div className="cell-title">
                数据源<span className="act">SOURCES</span>
              </div>
              {rawNews ? (
                <ul className="source-list bcell-flush">
                  {(
                    [
                      ["东财 7×24", rawNews.flash_news.length],
                      ["经济日历", rawNews.economic_calendar.length],
                      ["财联社", rawNews.cls_telegraph.length],
                      ["A 股要闻", rawNews.main_news.length],
                      ["央视新闻", rawNews.cctv_news.length],
                    ] as [string, number][]
                  ).map(([name, count]) => (
                    <li key={name}>
                      <span>{name}</span>
                      <span className={count > 0 ? "source-ok" : "source-off"}>
                        {count > 0 ? `${count} 条` : "无数据"}
                      </span>
                    </li>
                  ))}
                  {(overview?.sources ?? []).map((s) => (
                    <li key={s.name}>
                      <span>{s.name}</span>
                      <span className={s.ok ? "source-ok" : "source-off"}>
                        {s.ok ? s.detail : "不可用"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-copy">等待建立快照</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {overview?.error && <p className="data-note data-warn">行情提示：{overview.error}</p>}
    </div>
  );
}
