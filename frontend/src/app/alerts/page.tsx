"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, RotateCcw, Settings2 } from "lucide-react";
import type { AlertItem, AlertResponse } from "@/types/watch-alerts";
import { fmtPct, fmtPrice, tone } from "@/lib/market";

function badgeClass(value: "warn" | "info"): string {
  return value === "warn" ? "alert-badge warn" : "alert-badge info";
}

export default function AlertsPage() {
  const [data, setData] = useState<AlertResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/watchlist/alerts", { cache: "no-store" });
      const json = (await res.json()) as AlertResponse;
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
      setError(json.error ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "预警读取失败");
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

  const triggering = data?.items.filter((item) => item.triggers.length > 0) ?? [];
  const quiet = data?.items.filter((item) => item.triggers.length === 0) ?? [];

  const summary = useMemo(() => {
    if (!data) return "加载中";
    if (!data.items.length) return "自选为空";
    if (!triggering.length) return "当前无触发信号";
    return `${triggering.length} 只触发预警`;
  }, [data, triggering.length]);

  async function save(item: AlertItem, patch: Partial<AlertItem["rule"]>) {
    setSaving(item.code);
    try {
      const res = await fetch("/api/watchlist/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: item.code, rule: patch }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      await load();
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(null);
    }
  }

  async function reset(item: AlertItem) {
    setSaving(item.code);
    try {
      const res = await fetch("/api/watchlist/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: item.code, reset: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      await load();
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "重置失败");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="page-wrap">
      <section className="page-head">
        <div>
          <div className="kicker">Alerts · 自选预警</div>
          <h1>
            不盯盘，也<em>不漏掉关键信号</em>。
          </h1>
          <p className="page-sub">
            预警只对自选股生效；触发结果由当日行情与 5/10 日线实时计算，不保存历史价格。
          </p>
        </div>
        <button type="button" className="refresh-btn" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? "spin" : ""} />
          重新计算
        </button>
      </section>

      <div className="alert-summary">
        <div>
          <span className="alert-summary-label">状态</span>
          <b>{summary}</b>
        </div>
        <div>
          <span className="alert-summary-label">更新时间</span>
          <b className="num">{data?.as_of ? new Date(data.as_of).toLocaleTimeString("zh-CN", { hour12: false }) : "—"}</b>
        </div>
        <div>
          <span className="alert-summary-label">默认规则</span>
          <b>
            5 日线 · 涨跌 {data?.default_rule.rise_pct ?? 5}% / {data?.default_rule.fall_pct ?? 5}%
          </b>
        </div>
      </div>

      {error && (
        <div className="alert-note alert-note-flush">
          <AlertTriangle />
          <span>{error}</span>
        </div>
      )}
      {Boolean(data?.kline_skipped) && (
        <div className="alert-note alert-note-flush">
          <AlertTriangle />
          <span>
            自选超过 {data?.kline_budget} 只，本次只为前 {data?.kline_budget} 只计算日 K 预警；
            其余 {data?.kline_skipped} 只仅显示行情，不判断均线。
          </span>
        </div>
      )}

      {!data?.items.length ? (
        <section className="panel alert-empty">
          <p>自选里还没有股票。先到自选页添加，再回来设置预警。</p>
          <Link href="/watchlist" className="ghost-btn">
            去自选页
          </Link>
        </section>
      ) : (
        <>
          <section className="panel alert-panel">
            <div className="panel-header">
              <div>
                <h2>已触发</h2>
                <p>优先复核这些标的；预警是观察提示，不是买卖信号。</p>
              </div>
            </div>
            {triggering.length === 0 ? (
              <div className="panel-body">
                <p className="empty-copy">当前没有触发任何预警。规则仍然生效，刷新后会自动重新计算。</p>
              </div>
            ) : (
              <ul className="alert-list">
                {triggering.map((item) => (
                  <AlertRow
                    key={item.code}
                    item={item}
                    editing={editing === item.code}
                    saving={saving === item.code}
                    onEdit={() => setEditing(editing === item.code ? null : item.code)}
                    onSave={(patch) => void save(item, patch)}
                    onReset={() => void reset(item)}
                  />
                ))}
              </ul>
            )}
          </section>

          <section className="panel alert-panel">
            <div className="panel-header">
              <div>
                <h2>规则管理</h2>
                <p>所有自选股；未单独设置过的沿用默认规则。</p>
              </div>
            </div>
            <ul className="alert-list">
              {quiet.map((item) => (
                <AlertRow
                  key={item.code}
                  item={item}
                  editing={editing === item.code}
                  saving={saving === item.code}
                  onEdit={() => setEditing(editing === item.code ? null : item.code)}
                  onSave={(patch) => void save(item, patch)}
                  onReset={() => void reset(item)}
                />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function AlertRow({
  item,
  editing,
  saving,
  onEdit,
  onSave,
  onReset,
}: {
  item: AlertItem;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: (patch: Partial<AlertItem["rule"]>) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState<Partial<AlertItem["rule"]> | null>(null);
  const rule = { ...item.rule, ...draft };

  return (
    <li className="alert-row">
      <div className="alert-main">
        <div className="alert-name">
          <b>{item.quote_name || item.name}</b>
          <small>{item.code}</small>
        </div>
        <div className="alert-quote">
          <span className="num">{item.price === null ? "—" : fmtPrice(item.price)}</span>
          <span className={`num ${tone(item.change_pct)}`}>{fmtPct(item.change_pct)}</span>
        </div>
        <div className="alert-tags">
          {item.triggers.length ? (
            item.triggers.map((trigger) => (
              <span key={trigger.rule} className={badgeClass(trigger.severity)} title={trigger.detail}>
                {trigger.label}
              </span>
            ))
          ) : (
            <span className="muted">未触发</span>
          )}
          {!item.kline_available && <span className="alert-badge muted">K 线缺失</span>}
        </div>
        <button type="button" className="alert-edit" onClick={onEdit} aria-expanded={editing}>
          <Settings2 />
          规则
        </button>
      </div>

      {editing && (
        <div className="alert-editor">
          <label>
            <input
              type="checkbox"
              checked={rule.break_ma5}
              onChange={(e) => setDraft({ ...draft, break_ma5: e.target.checked })}
            />
            跌破 5 日线
          </label>
          <label>
            <input
              type="checkbox"
              checked={rule.break_ma10}
              onChange={(e) => setDraft({ ...draft, break_ma10: e.target.checked })}
            />
            跌破 10 日线
          </label>
          <label className="alert-threshold">
            涨幅 ≥
            <input
              type="number"
              min={0}
              max={20}
              step={0.5}
              value={rule.rise_pct ?? ""}
              onChange={(e) => setDraft({ ...draft, rise_pct: e.target.value === "" ? null : Number(e.target.value) })}
            />
            %
          </label>
          <label className="alert-threshold">
            跌幅 ≥
            <input
              type="number"
              min={0}
              max={20}
              step={0.5}
              value={rule.fall_pct ?? ""}
              onChange={(e) => setDraft({ ...draft, fall_pct: e.target.value === "" ? null : Number(e.target.value) })}
            />
            %
          </label>
          <div className="alert-actions">
            <button type="button" className="primary-btn" onClick={() => onSave(rule)} disabled={saving}>
              保存
            </button>
            <button type="button" className="ghost-btn" onClick={onReset} disabled={saving}>
              <RotateCcw />
              恢复默认
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
