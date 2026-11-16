"use client";

import { useState, useSyncExternalStore } from "react";
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  BarChart3,
  Brain,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Eye,
  Layers,
  LineChart,
  ListChecks,
  ShieldAlert,
  Sparkles,
  Wallet,
  XCircle,
} from "lucide-react";
import type { NewsAnalysis, NewsSectorLink } from "@/types";
import type { FetchPhase } from "@/hooks/useNewsData";
import type { ClusteredNewsItem } from "@/lib/news-cluster";
import { matchEvidence, linkTimeLabel } from "@/lib/evidence-link";
import {
  getNewsSnapshot,
  subscribeNewsSnapshot,
  requestNewsHighlight,
} from "@/lib/news-store";

interface Props {
  analysis: NewsAnalysis | null;
  loading: boolean;
  phase: FetchPhase;
}

function arr<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  const s = String(value).trim();
  return s === "" || s === "None" || s === "null" ? fallback : s;
}

function sentimentClass(sentiment: string | undefined): string {
  if (sentiment?.includes("多")) return "bull";
  if (sentiment?.includes("空")) return "bear";
  return "neutral";
}

/** 交叉验证结论 -> 样式与文案 */
const CONFIRM_STYLE: Record<string, { cls: string; label: string }> = {
  已确认: { cls: "ok", label: "已确认" },
  部分确认: { cls: "partial", label: "部分确认" },
  未确认: { cls: "unknown", label: "未确认" },
  相反: { cls: "bad", label: "走势相反" },
};

function ConfirmBadge({ value }: { value: string | undefined }) {
  const key = text(value, "未确认");
  const style = CONFIRM_STYLE[key] ?? CONFIRM_STYLE["未确认"];
  return <span className={`confirm-badge ${style.cls}`}>{style.label}</span>;
}

function Confidence({ value }: { value: number | undefined }) {
  const n = Math.max(0, Math.min(5, Math.round(value ?? 0)));
  return (
    <span className="conf-dots" title={`置信度 ${n}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= n ? "on" : ""} />
      ))}
    </span>
  );
}

function Section({
  icon,
  title,
  hint,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="ai-section">
      <div className="ai-section-head">
        {icon}
        <h3>{title}</h3>
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}

/**
 * 结论行 → 原始新闻的可点证据 chip（纯客户端匹配，不改后端与 prompt）。
 * 匹配不上就不渲染——产品第一原则是结论必须能与来源对应，绝不硬凑链接。
 * 点击后向 news-store 发高亮请求：NewsFeed 负责切回能看见该条目的页签，
 * NewsCard 负责滚动定位并做 1.6s 的背景淡入淡出。
 */
function EvidenceChips({ row, items }: { row: NewsSectorLink; items: ClusteredNewsItem[] }) {
  const links = matchEvidence(row, items);
  if (!links.length) return null;
  return (
    <div className="chips" style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }}>
      {links.map((link) => {
        const time = linkTimeLabel(link.time);
        return (
          <button
            key={`${link.kind}-${link.id}`}
            type="button"
            className="chip chip-sm"
            style={{ cursor: "pointer" }}
            title="点击定位到快报中的对应新闻"
            onClick={() => requestNewsHighlight(link.id)}
          >
            {link.kind === "evidence" ? "证据" : "相关"} · {link.source || "未知来源"}
            {time ? ` ${time}` : ""}
          </button>
        );
      })}
    </div>
  );
}

export default function AiAnalysisPanel({ analysis, loading, phase }: Props) {
  // 完整报告默认折叠（2026-10-24）：15 个小节全铺开有 1.2 万 px 高，
  // 盘前页只要「结论 + 综合研判」就能决策，其余按需展开。
  const [expanded, setExpanded] = useState(false);
  // 聚类后的新闻快照：结论行的证据 chip 用它做匹配（page.tsx 不可改，走 store 订阅）
  const snapshot = useSyncExternalStore(subscribeNewsSnapshot, getNewsSnapshot, getNewsSnapshot);
  const mode = analysis?.analysis_mode;
  const analyzing = loading && phase === "analyzing";
  // 模型供应商显示名。以前这里写死「豆包综合分析」，换供应商后就成了假话。
  const providerLabel =
    {
      doubao: "豆包",
      workbuddy: "WorkBuddy",
      deepseek: "DeepSeek",
      glm: "GLM",
      kimi: "Kimi",
    }[analysis?.llm_provider ?? ""] ?? "外部模型";

  const env = analysis?.market_environment ?? null;
  const flow = analysis?.capital_flow ?? null;
  const tech = analysis?.technical_position ?? null;
  const cross = analysis?.cross_validation ?? null;
  const rotation = analysis?.sector_rotation ?? null;
  const linkage = arr(analysis?.news_sector_linkage);
  const hotspots = arr(analysis?.sector_hotspots);
  const scenarios = arr(analysis?.scenarios);
  const watchlist = arr(analysis?.watchlist);
  const headlines = arr(analysis?.pre_market_headlines);
  const bull = arr(analysis?.bullish_factors);
  const bear = arr(analysis?.bearish_factors);
  const policy = arr(analysis?.policy_developments);
  const intl = analysis?.international_markets ?? null;
  const risks = arr(analysis?.risk_warnings);
  const focus = arr(analysis?.key_focus_today);

  return (
    <section className="panel ai-panel">
      <div className="panel-header">
        <div>
          <h2>AI 综合研判</h2>
        </div>
        <div className="ai-state">
          <Activity className="h-4 w-4" />
          {analyzing
            ? "综合分析中…"
            : analysis
              ? mode === "local-evidence"
                ? "本地证据分析"
                : `${providerLabel}综合分析`
              : "待生成"}
        </div>
      </div>

      <div className="ai-body">
        {!analysis && (
          <div className="empty-copy">
            {analyzing
              ? "正在把行情数据与新闻一起送进模型做交叉验证，约需 1~2 分钟…"
              : "点击“获取新闻并分析”后，这里会给出综合研判。分析失败不影响下方原始新闻与板块监测。"}
          </div>
        )}

        {analysis && (
          <>
            {/* 结论 */}
            <div className="ai-verdict">
              <div className={`sentiment ${sentimentClass(analysis.market_sentiment)}`}>
                {text(analysis.market_sentiment, "无法判断")}
              </div>
              <div>
                <div className="ai-verdict-meta">
                  {typeof analysis.sentiment_score === "number" && (
                    <span className="score-chip num">
                      情绪分 {analysis.sentiment_score > 0 ? "+" : ""}
                      {analysis.sentiment_score}
                    </span>
                  )}
                  <Confidence value={analysis.confidence} />
                  {text(analysis.risk_level) && (
                    <span className={`risk-chip level-${text(analysis.risk_level)}`}>
                      风险等级 {text(analysis.risk_level)}
                    </span>
                  )}
                </div>
                <p className="ai-reason">{text(analysis.sentiment_reason, "暂无足够信息形成判断")}</p>
              </div>
            </div>

            {/* 综合研判 */}
            {text(analysis.comprehensive_summary) && (
              <Section icon={<Sparkles className="h-4 w-4" />} title="综合研判">
                <p className="ai-summary">{text(analysis.comprehensive_summary)}</p>
              </Section>
            )}

            {/* 完整报告（默认折叠）：市场环境 / 资金 / 联动验证 / 热点 /
                情景推演 / 要闻排序 / 政策 … 全部细节按需展开 */}
            <button
              type="button"
              className="ai-toggle"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              {expanded ? "收起完整报告" : "展开完整报告 · 联动验证 / 热点 / 情景推演"}
            </button>
            <div className="ai-full" hidden={!expanded}>
            {/* 市场环境 */}
            {env && (
              <Section icon={<Compass className="h-4 w-4" />} title="市场环境四维">
                <div className="env-chips">
                  {[
                    ["趋势", env.trend],
                    ["风险偏好", env.risk_appetite],
                    ["流动性", env.liquidity],
                    ["风格", env.style],
                  ]
                    .filter(([, v]) => text(v))
                    .map(([label, v]) => (
                      <span className="env-chip" key={String(label)}>
                        <small>{label}</small>
                        <b>{text(v)}</b>
                      </span>
                    ))}
                </div>
                {text(env.note) && <p className="ai-note">{text(env.note)}</p>}
              </Section>
            )}

            <div className="ai-grid-2">
              {/* 市场宽度解读 */}
              {text(analysis.breadth_reading) && (
                <Section icon={<BarChart3 className="h-4 w-4" />} title="市场宽度解读">
                  <p className="ai-note">{text(analysis.breadth_reading)}</p>
                </Section>
              )}

              {/* 资金面 */}
              {flow && (
                <Section icon={<Wallet className="h-4 w-4" />} title="资金流向">
                  {text(flow.summary) && <p className="ai-note">{text(flow.summary)}</p>}
                  {arr(flow.net_inflow_sectors).length > 0 && (
                    <div className="flow-row">
                      <small>净流入</small>
                      <div className="chips">
                        {arr(flow.net_inflow_sectors).map((s, i) => (
                          <span className="chip chip-up" key={`${s}-${i}`}>
                            {text(s)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {arr(flow.net_outflow_sectors).length > 0 && (
                    <div className="flow-row">
                      <small>净流出</small>
                      <div className="chips">
                        {arr(flow.net_outflow_sectors).map((s, i) => (
                          <span className="chip chip-down" key={`${s}-${i}`}>
                            {text(s)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {text(flow.signal) && <p className="ai-note">资金姿态：{text(flow.signal)}</p>}
                </Section>
              )}
            </div>

            {/* 技术位置 */}
            {tech && (
              <Section icon={<LineChart className="h-4 w-4" />} title="指数技术位置">
                {text(tech.index_view) && <p className="ai-note">{text(tech.index_view)}</p>}
                {arr(tech.key_levels).length > 0 && (
                  <div className="chips">
                    {arr(tech.key_levels).map((lv, i) => (
                      <span className="chip" key={i}>
                        {text(lv)}
                      </span>
                    ))}
                  </div>
                )}
                {text(tech.volume_note) && <p className="ai-note">{text(tech.volume_note)}</p>}
              </Section>
            )}

            {/* 新闻 → 板块联动验证（核心） */}
            {linkage.length > 0 && (
              <Section
                icon={<Crosshair className="h-4 w-4" />}
                title="新闻 → 板块联动验证"
              >
                <ul className="linkage-list">
                  {linkage.map((row, i) => (
                    <li key={i}>
                      <div className="linkage-top">
                        <ConfirmBadge value={row.market_confirmation} />
                        <span className="linkage-news">{text(row.news)}</span>
                      </div>
                      <div className="linkage-meta">
                        {arr(row.sectors).length > 0 && (
                          <span className="chips">
                            {arr(row.sectors).map((s, j) => (
                              <span className="chip chip-sm" key={j}>
                                {text(s)}
                              </span>
                            ))}
                          </span>
                        )}
                        {text(row.expectation) && <span className="muted">预期：{text(row.expectation)}</span>}
                      </div>
                      {text(row.evidence) && <p className="linkage-evidence">证据：{text(row.evidence)}</p>}
                      {text(row.note) && <p className="linkage-note">{text(row.note)}</p>}
                      <EvidenceChips row={row} items={snapshot.items} />
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {/* 交叉验证汇总 */}
            {cross && (
              <Section icon={<ListChecks className="h-4 w-4" />} title="交叉验证汇总">
                <div className="cross-grid">
                  <div className="cross-cell cross-ok">
                    <div className="cross-title">
                      <BadgeCheck className="h-4 w-4" /> 已被市场证实
                    </div>
                    {arr(cross.confirmed).length === 0 ? (
                      <p className="muted">无</p>
                    ) : (
                      <ul>
                        {arr(cross.confirmed).map((v, i) => (
                          <li key={i}>{text(v)}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="cross-cell cross-bad">
                    <div className="cross-title">
                      <XCircle className="h-4 w-4" /> 与市场走势相反
                    </div>
                    {arr(cross.contradicted).length === 0 ? (
                      <p className="muted">无</p>
                    ) : (
                      <ul>
                        {arr(cross.contradicted).map((v, i) => (
                          <li key={i}>{text(v)}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="cross-cell cross-unknown">
                    <div className="cross-title">
                      <AlertTriangle className="h-4 w-4" /> 数据缺失无法验证
                    </div>
                    {arr(cross.gaps).length === 0 ? (
                      <p className="muted">无</p>
                    ) : (
                      <ul>
                        {arr(cross.gaps).map((v, i) => (
                          <li key={i}>{text(v)}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </Section>
            )}

            {/* 热点板块 */}
            {hotspots.length > 0 && (
              <Section icon={<Layers className="h-4 w-4" />} title="热点板块（含真实涨跌幅）">
                <div className="hotspot-grid">
                  {hotspots.map((h, i) => (
                    <div className="hotspot-card" key={`${h.sector}-${i}`}>
                      <div className="hotspot-top">
                        <b>{text(h.sector)}</b>
                        {typeof h.board_change_pct === "number" && (
                          <span className={`num ${h.board_change_pct > 0 ? "up" : h.board_change_pct < 0 ? "down" : "flat"}`}>
                            {h.board_change_pct > 0 ? "+" : ""}
                            {h.board_change_pct.toFixed(2)}%
                          </span>
                        )}
                      </div>
                      <div className="hotspot-tags">
                        {text(h.strength) && <span className="tag">强度 {text(h.strength)}</span>}
                        {text(h.driver_type) && <span className="tag tag-driver">{text(h.driver_type)}</span>}
                        {text(h.persistence) && <span className="tag">持续性 {text(h.persistence)}</span>}
                      </div>
                      <p className="hotspot-catalyst">{text(h.catalyst, "暂无可对应的直接催化剂")}</p>
                      {text(h.note) && <p className="hotspot-note">{text(h.note)}</p>}
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* 板块轮动 */}
            {rotation && (arr(rotation.leading).length > 0 || arr(rotation.lagging).length > 0) && (
              <Section icon={<Activity className="h-4 w-4" />} title="板块轮动">
                <div className="flow-row">
                  <small>领涨</small>
                  <div className="chips">
                    {arr(rotation.leading).map((s, i) => (
                      <span className="chip chip-up" key={i}>
                        {text(s)}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flow-row">
                  <small>领跌</small>
                  <div className="chips">
                    {arr(rotation.lagging).map((s, i) => (
                      <span className="chip chip-down" key={i}>
                        {text(s)}
                      </span>
                    ))}
                  </div>
                </div>
                {text(rotation.rotation_logic) && <p className="ai-note">{text(rotation.rotation_logic)}</p>}
              </Section>
            )}

            {/* 情景推演 */}
            {scenarios.length > 0 && (
              <Section icon={<Eye className="h-4 w-4" />} title="情景推演">
                <div className="scenario-grid">
                  {scenarios.map((s, i) => {
                    const tone = s.name === "乐观" ? "bull" : s.name === "悲观" ? "bear" : "neutral";
                    return (
                      <div className={`scenario-card ${tone}`} key={i}>
                        <div className="scenario-top">
                          <b>{text(s.name, `情景${i + 1}`)}</b>
                          {text(s.probability) && <span className="tag">概率 {text(s.probability)}</span>}
                        </div>
                        {text(s.trigger) && (
                          <p>
                            <small>触发</small>
                            {text(s.trigger)}
                          </p>
                        )}
                        {text(s.market_implication) && (
                          <p>
                            <small>含义</small>
                            {text(s.market_implication)}
                          </p>
                        )}
                        {arr(s.sectors).length > 0 && (
                          <div className="chips">
                            {arr(s.sectors).map((sec, j) => (
                              <span className="chip chip-sm" key={j}>
                                {text(sec)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Section>
            )}

            <div className="ai-grid-2">
              {/* 风险 */}
              <Section icon={<ShieldAlert className="h-4 w-4" />} title="风险提示">
                {risks.length === 0 ? (
                  <p className="muted">无明确风险提示。</p>
                ) : (
                  <ul className="risk-list ai-risk">
                    {risks.map((r, i) => (
                      <li key={i}>
                        <ShieldAlert className="risk-icon h-4 w-4" />
                        {text(r)}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {/* 关注标的 */}
              <Section icon={<Eye className="h-4 w-4" />} title="关注标的">
                {watchlist.length === 0 ? (
                  <p className="muted">无</p>
                ) : (
                  <ul className="watch-list">
                    {watchlist.map((w, i) => (
                      <li key={`${w.code}-${i}`}>
                        <div className="watch-top">
                          <b>{text(w.name, "—")}</b>
                          {text(w.code) && <span className="num stock-cd">{text(w.code)}</span>}
                        </div>
                        {text(w.reason) && <p>{text(w.reason)}</p>}
                        {text(w.trigger) && <p className="muted">触发：{text(w.trigger)}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>

            {/* 要闻 */}
            {headlines.length > 0 && (
              <Section icon={<Brain className="h-4 w-4" />} title="盘前要闻">
                <ul className="headline-list">
                  {headlines.map((h, i) => (
                    <li key={i}>
                      <div className="headline-top">
                        <span className={`impact ${h.impact === "利多" ? "bullish" : h.impact === "利空" ? "bearish" : ""}`}>
                          {text(h.impact, "中性")}
                        </span>
                        <span className="headline-title">{text(h.title)}</span>
                        <Confidence value={h.confidence} />
                      </div>
                      {text(h.summary) && <p className="headline-summary">{text(h.summary)}</p>}
                      {arr(h.sectors).length > 0 && (
                        <div className="chips">
                          {arr(h.sectors).map((s, j) => (
                            <span className="chip chip-sm" key={j}>
                              {text(s)}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {/* 利好/利空 */}
            {(bull.length > 0 || bear.length > 0) && (
              <div className="ai-grid-2">
                <Section icon={<Activity className="h-4 w-4" />} title="利好因素">
                  {bull.length === 0 ? (
                    <p className="muted">无</p>
                  ) : (
                    <ul className="factor-list">
                      {bull.map((f, i) => (
                        <li key={i}>
                          <b>{text(f.factor)}</b>
                          {arr(f.sectors_affected).length > 0 && <span className="muted"> · {arr(f.sectors_affected).join("、")}</span>}
                          {f.source && <small className="muted">（{text(f.source)}）</small>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section icon={<Activity className="h-4 w-4" />} title="利空因素">
                  {bear.length === 0 ? (
                    <p className="muted">无</p>
                  ) : (
                    <ul className="factor-list">
                      {bear.map((f, i) => (
                        <li key={i}>
                          <b>{text(f.factor)}</b>
                          {arr(f.sectors_affected).length > 0 && <span className="muted"> · {arr(f.sectors_affected).join("、")}</span>}
                          {f.source && <small className="muted">（{text(f.source)}）</small>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </div>
            )}

            {/* 政策 + 国际 + 重点 */}
            <div className="ai-grid-3">
              {policy.length > 0 && (
                <Section icon={<Layers className="h-4 w-4" />} title="政策动态">
                  <ul className="factor-list">
                    {policy.map((p, i) => (
                      <li key={i}>
                        <b>{text(p.policy)}</b>
                        {arr(p.sectors_affected).length > 0 && <span className="muted"> · {arr(p.sectors_affected).join("、")}</span>}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              {intl && (
                <Section icon={<Compass className="h-4 w-4" />} title="国际市场">
                  <ul className="factor-list">
                    {[intl.us_market, intl.europe_market, intl.asia_overnight]
                      .filter(Boolean)
                      .map((m, i) => (
                        <li key={i}>
                          <b>{text(m?.index)}</b> <span className="num">{text(m?.change)}</span>
                          {text(m?.summary) && <p className="muted">{text(m?.summary)}</p>}
                        </li>
                      ))}
                    {arr(intl.key_global_events).map((e, i) => (
                      <li key={`e-${i}`}>{text(e)}</li>
                    ))}
                    {!intl.us_market && !intl.europe_market && !intl.asia_overnight && arr(intl.key_global_events).length === 0 && (
                      <li className="muted">本次未取得隔夜外盘数据，不做推断。</li>
                    )}
                  </ul>
                </Section>
              )}

              {focus.length > 0 && (
                <Section icon={<ListChecks className="h-4 w-4" />} title="今日重点核对">
                  <ul className="factor-list">
                    {focus.map((f, i) => (
                      <li key={i}>{text(f)}</li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
            </div>{/* /ai-full */}

            {/* 数据来源与免责 */}
            <div className="ai-footnote">
              {text(analysis.market_as_of) && (
                <span>
                  本次分析使用的市场数据时间：<b className="num">{text(analysis.market_as_of)}</b>
                </span>
              )}
              {arr(analysis.market_sources).length > 0 && (
                <span>
                  数据源：
                  {arr(analysis.market_sources)
                    .map((s) => `${s.name}${s.ok ? "" : "（不可用）"}`)
                    .join("、")}
                </span>
              )}
              {analysis.provider_error && (
                <span className="data-warn">
                  <AlertTriangle className="inline h-3.5 w-3.5" /> {text(analysis.provider_error)}
                </span>
              )}
              <span className="muted">
                以上为基于已有新闻与行情数据的归纳与交叉验证，不构成投资建议，也不代表对未来走势的预测。
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
