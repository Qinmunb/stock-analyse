"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Sparkles, X } from "lucide-react";
import { fmtPct, tone } from "@/lib/market";
import { useLiveQuotes, withLivePrice } from "@/hooks/useLiveQuotes";

/**
 * AI 精选 · 次日验证。
 * 后端从盘后条件池（三套硬口径的并集）里让模型挑 5 只次日买入候选，
 * 这里负责：跑一次选择、把选中的票加进自选、展示次日验证与累计正确率。
 * 正确率口径写在面板底部，和后端 ai_pick_service 的判定保持一致：
 * 正确 = 选股日收盘买入、下一交易日收盘上涨；停牌不计入分母。
 */

interface AiPick {
  code: string;
  name: string;
  price: number | null;
  change_pct: number | null;
  reason: string;
  confidence: number;
  passed_sets: string[];
}

interface AiValidation {
  trade_date: string;
  results: { code: string; name: string; next_change_pct: number; correct: boolean }[];
  correct: number;
  evaluated: number;
  accuracy: number;
}

interface AiBatch {
  trade_date: string;
  generated_at: string;
  // "doubao" = 真的调了模型；"local-rule" = 模型不可用、降级成规则打分。
  // 这两个值必须在界面上区分开，否则「AI 精选」悄悄变成「规则精选」也没人知道。
  provider: string;
  provider_error?: string;
  pool_size: number;
  picks: AiPick[];
  next_trade_date: string | null;
  validation: AiValidation | null;
}

interface AiPayload {
  batches: AiBatch[];
  latest: AiBatch | null;
  summary: { batches_evaluated: number; picks_evaluated: number; picks_correct: number; accuracy: number | null } | null;
  /** 本次请求顺带从自选里清掉的验证失败票（app_kv 游标保证每条验证只清一次） */
  auto_removed?: { code: string; name: string; next_change_pct: number }[];
  error?: string;
}

const EMPTY: AiPayload = { batches: [], latest: null, summary: null };

/**
 * provider 字段是后端配置的供应商标识（doubao / workbuddy / deepseek …）。
 * 只有 "local-rule" 代表降级，其它都算模型真实参与，所以要给个好读的名字。
 */
function providerLabel(p: string): string {
  const map: Record<string, string> = {
    doubao: "豆包模型",
    workbuddy: "WorkBuddy 模型",
    deepseek: "DeepSeek 模型",
    glm: "GLM 模型",
    kimi: "Kimi 模型",
  };
  return map[p] || `${p} 模型`;
}

/**
 * 解析接口响应。返回 HTML（而不是 JSON）时给出能直接行动的诊断：
 * 登录态失效 / 被旧 Service Worker 接管 / 路由未就绪，而不是一句
 * 「Unexpected token '<'」把人扔在原地。
 */
async function readJson<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new Error("登录态失效，请重新登录后再试");
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) {
    const sw = navigator.serviceWorker?.controller ? "；页面正被旧 Service Worker 接管，请硬刷新（Ctrl+Shift+R）" : "";
    throw new Error(`接口返回了页面而不是数据（HTTP ${res.status}）${sw}，请硬刷新后重试`);
  }
  return (await res.json()) as T;
}

export default function AiPicksPanel({ onCount, intraday = false }: { onCount?: (n: number) => void; intraday?: boolean }) {
  const [payload, setPayload] = useState<AiPayload>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // 开发期新增路由的首次请求可能 404（路由还没注册完），重试一次再报错
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch("/api/watchlist/ai-picks", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const next = await readJson<AiPayload>(res);
        setPayload(next);
        onCount?.(next.latest?.picks.length ?? 0);
        return;
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        setPayload({ ...EMPTY, error: "读取 AI 精选记录失败" });
      }
    }
  }, [onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 把一批选中的票加进当前账号的自选（幂等，重复加不会报错）。 */
  const addBatch = useCallback(async (batch: AiBatch) => {
    setAdding(true);
    try {
      let added = 0;
      for (const p of batch.picks) {
        const res = await fetch("/api/watchlist/my", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: p.code, name: p.name }),
        });
        const isJson = (res.headers.get("content-type") || "").includes("application/json");
        if (res.ok && isJson) added += 1;
      }
      setNotice(`已把 ${added} 只加入自选（重复的自动跳过）`);
    } catch {
      setNotice("加入自选失败，请到自选页手动添加");
    } finally {
      setAdding(false);
    }
  }, []);

  async function run() {
    setBusy(true);
    setRunError(null);
    setNotice(null);
    try {
      let out: { ok: boolean; error?: string; batch?: AiBatch } | null = null;
      let lastError = "";
      // 只对「路由还没注册好」这类瞬时失败重试一次（404 / 连接被拒）；
      // 后端明确返回的失败（模型不可用且降级失败、池子不足）不重试，直接展示原因。
      for (let attempt = 0; attempt < 2 && !out; attempt++) {
        try {
          const res = await fetch("/api/watchlist/ai-picks", { method: "POST" });
          if (res.status === 404 && attempt === 0) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          out = await readJson<{ ok: boolean; error?: string; batch?: AiBatch }>(res);
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
        }
      }
      if (!out || !out.ok || !out.batch) {
        setRunError(out?.error || lastError || "AI 未给出有效选择");
      } else {
        setNotice(`AI 从 ${out.batch.pool_size} 只条件池里选了 ${out.batch.picks.length} 只`);
        void addBatch(out.batch);
      }
      await load();
    } catch {
      setRunError("调用失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  const latest = payload.latest;
  const summary = payload.summary;

  // 精选名单的现价/当日% 同样叠加实时行情：批次里的值停留在选股那一刻，
  // 盘中看会误判「还能不能按这个价买」。验证结果是对账定论，不做覆盖。
  const aiCodes = useMemo(() => (latest?.picks || []).map((p) => p.code).filter(Boolean), [latest]);
  const live = useLiveQuotes(aiCodes);
  const shownPicks = useMemo(
    () => withLivePrice(latest?.picks || [], live.quotes),
    [latest, live.quotes]
  );

  return (
    <div className="ai-picks">
      {intraday && <p className="data-note">此处保留盘后 AI 批次与历史验证，盘中预筛不会生成或验证 AI 收盘批次。</p>}
      <div className="ai-picks-bar">
        <button type="button" className="primary-btn" onClick={run} disabled={busy || intraday}>
          <Sparkles className={busy ? "spin" : ""} />
          {busy ? "AI 分析中…" : "让 AI 从条件池选 5 只"}
        </button>
        {latest && (
          <button type="button" className="ghost-btn" onClick={() => void addBatch(latest)} disabled={adding}>
            加入自选
          </button>
        )}
        {latest && (
          <span className="data-note" style={{ marginTop: 0 }}>
            选股日 {latest.trade_date} · 条件池 {latest.pool_size} 只 · {latest.generated_at}
          </span>
        )}
        {latest && (
          <span className={`ai-provider ${latest.provider === "local-rule" ? "is-fallback" : "is-model"}`}>
            {latest.provider === "local-rule" ? "本地规则选出（模型未生效）" : `${providerLabel(latest.provider)}选出`}
          </span>
        )}
      </div>

      {/* 模型不可用时把原因摆出来：用户要知道「这次不是 AI 选的」以及为什么。 */}
      {latest && latest.provider === "local-rule" && latest.provider_error && (
        <div className="alert-note" style={{ margin: "12px 0 0" }}>
          <AlertTriangle />
          <span>{latest.provider_error}</span>
        </div>
      )}

      {/* 验证失败的票已被自动移出自选：删了什么要让用户知道，不能悄悄消失 */}
      {!runError && !notice && payload.auto_removed && payload.auto_removed.length > 0 && (
        <div className="alert-note" style={{ margin: "12px 0 0" }}>
          <X />
          <span>
            已自动移出自选 {payload.auto_removed.length} 只验证失败的票：
            {payload.auto_removed
              .map((r) => `${r.name}（${r.next_change_pct > 0 ? "+" : ""}${r.next_change_pct}%）`)
              .join("、")}
          </span>
        </div>
      )}
      {runError && (
        <div className="alert-note" style={{ margin: "12px 0 0" }}>
          <X />
          <span>{runError}</span>
        </div>
      )}
      {notice && !runError && (
        <div className="alert-note" style={{ margin: "12px 0 0" }}>
          <Check />
          <span>{notice}</span>
        </div>
      )}
      {payload.error && (
        <div className="alert-note" style={{ margin: "12px 0 0" }}>
          <X />
          <span>{payload.error}</span>
        </div>
      )}

      {!latest && !busy && (
        <p className="data-note">
          还没有 AI 精选记录。点上面按钮：后端会取盘后四套口径的并集作为条件池，
          交给模型挑出次日买入风险收益比最佳的 5 只，并自动加入自选；
          下一个交易日跑盘后扫描时自动对账，正确率在这里累计。
        </p>
      )}

      {latest && (
        <>
          <ul className="ai-pick-list">
            {shownPicks.map((p, i) => (
              <li className="ai-pick" key={p.code}>
                <span className="ai-pick-idx">{i + 1}</span>
                <span className="ai-pick-main">
                  <b>
                    {p.name}
                    <small>{p.code}</small>
                  </b>
                  <span className="ai-pick-reason">{p.reason || "（模型未给理由）"}</span>
                </span>
                <span className="ai-pick-side">
                  <span className={`num ${tone(p.change_pct)}`}>{fmtPct(p.change_pct)}</span>
                  <small>
                    {p.price != null ? p.price.toFixed(2) : "—"} 元 · {p.passed_sets.join("/")}
                  </small>
                </span>
                <span className="ai-conf" title={`模型信心 ${p.confidence}/5`}>
                  {Array.from({ length: 5 }).map((_, k) => (
                    <i key={k} className={k < p.confidence ? "on" : ""} />
                  ))}
                </span>
              </li>
            ))}
          </ul>

          {latest.validation ? (
            <div className="ai-val">
              <div className="ai-val-head">
                <span>
                  次日验证 · {latest.validation.trade_date}（{latest.validation.correct}/
                  {latest.validation.evaluated} 正确，{latest.validation.accuracy}%）
                </span>
              </div>
              <ul className="ai-val-list">
                {latest.validation.results.map((r) => (
                  <li key={r.code}>
                    <span>{r.name}</span>
                    <span className={`num ${tone(r.next_change_pct)}`}>{fmtPct(r.next_change_pct)}</span>
                    <span className={`ai-mark ${r.correct ? "ok" : "bad"}`}>{r.correct ? "对" : "错"}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="data-note">
              待验证：{latest.next_trade_date ? `${latest.next_trade_date} 盘后扫描时自动对账` : "下一交易日确定后自动对账"}。
              口径 = 选股日收盘买入、次日收盘上涨记为正确。
            </p>
          )}
        </>
      )}

      {summary && summary.picks_evaluated > 0 && (
        <div className="ai-acc">
          <b>{summary.accuracy}%</b>
          <span>
            累计正确率 · 已验证 {summary.batches_evaluated} 批 / {summary.picks_evaluated} 只 / 对 {summary.picks_correct} 只
          </span>
        </div>
      )}

      {payload.batches.length > 1 && (
        <section className="ai-history-section" aria-label="历史验证记录">
          <div className="ai-history-heading"><b>历史验证</b><span>左右滑动查看 · {payload.batches.length - 1} 批</span></div>
          <ul className="ai-history" tabIndex={0} aria-label="横向滚动的历史验证批次">
            {payload.batches.slice(1).map((b) => (
              <li key={b.trade_date}>
                <time>{b.trade_date}</time>
                <b>{b.validation ? b.validation.accuracy + "%" : "待验证"}</b>
                <span>{b.validation ? "正确 " + b.validation.correct + " / " + b.validation.evaluated + " 只" : "入选 " + b.picks.length + " 只"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="data-note">
        验证口径：选股日收盘价买入、下一个交易日收盘价上涨记为正确，平盘与下跌记为错；
        停牌或快照缺失的票不计入分母；只在「恰好下一个交易日」的扫描里对账，隔日数据不冒充次日。
        AI 选择与验证均为研究参考，不构成投资建议。
      </p>
    </div>
  );
}
