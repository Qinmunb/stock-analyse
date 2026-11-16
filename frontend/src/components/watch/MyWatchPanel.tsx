"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, ListChecks, ListFilter, RefreshCw, Trash2, X } from "lucide-react";
import { useMyWatch } from "@/hooks/useMyWatch";
import { fmtAmount, fmtPct, fmtPrice, tone } from "@/lib/market";
import { onPageVisible, pageHidden } from "@/lib/page-visibility";
import StockPicker from "./StockPicker";
import KlinePanel from "./KlinePanel";

// 「我的自选」完整面板。
//
// 布局取舍（2026-10-22 重做，参照同花顺自选页的密度）：
// 原来用 <table> + 全站的「表格卡片化」规则做移动端，结果一只票在手机上占五行
// （名称、现价、涨跌幅、操作各一行），一屏只看得到三只。
// 现在改成行式列表：一行一只票，左名称+代码，右价格与涨跌幅，行尾操作。
// 手机 4 列 / 平板 5 列 / 桌面 7 列，靠 grid-template-columns 切，不再依赖 td 标签。
//
// 表头可点排序（涨幅、成交额），与同花顺一致；点「证券」回到手动顺序。
//
// 「加自选」有两条路，用户按当时状态选：
// 1. 全市场选股器（默认）：按涨幅/成交额/换手翻全市场，点一下就加 —— 应对"不知道买啥"；
// 2. 搜索（在选股器里）：知道代码或名称时直接过滤。
//
// 「批量管理」（2026-11-06 新增）：进入管理模式后收起数字列，整行即勾选，
// 顶部工具条做全选与批量移出；AI 精选验证失败自动移出的兜底手动通道。

function quoteStamp(t: string | null): string {
  // 20261019150003 -> 10-19 15:00
  if (!t || t.length < 12) return "—";
  return `${t.slice(4, 6)}-${t.slice(6, 8)} ${t.slice(8, 10)}:${t.slice(10, 12)}`;
}

type SortKey = "manual" | "change" | "change_asc" | "amount" | "turnover";

const SORT_LABEL: Record<SortKey, string> = {
  manual: "手动顺序",
  change: "涨幅降序",
  change_asc: "涨幅升序",
  amount: "成交额降序",
  turnover: "换手降序",
};

export default function MyWatchPanel() {
  const { items, asOf, error, loading, pending, remove, removeMany, reload } = useMyWatch();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sort, setSort] = useState<SortKey>("manual");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCode, setConfirmCode] = useState<string | null>(null);
  // 批量管理模式：勾选集合 + 「移出所选」的二次确认
  const [manage, setManage] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [batchConfirm, setBatchConfirm] = useState(false);
  // 当前展开 K 线的股票代码（同时只开一个：手机上多开会让页面无限长）
  const [chartCode, setChartCode] = useState<string | null>(null);
  const [hoverCode, setHoverCode] = useState<string | null>(null);

  // 交易时段内每分钟自己刷一遍价：自选是"看一眼"的场景，不该让用户手动点刷新。
  // 后台标签页跳过，回前台立即补一次，避免切回来看到旧价。
  useEffect(() => {
    const t = setInterval(() => {
      if (!pageHidden()) void reload();
    }, 60_000);
    const off = onPageVisible(() => void reload());
    return () => {
      clearInterval(t);
      off();
    };
  }, [reload]);

  async function handleRemove(code: string) {
    setBusy(code);
    await remove(code);
    setBusy(null);
    setConfirmCode(null);
  }

  async function handleRemoveMany() {
    if (!checked.size) return;
    await removeMany([...checked]);
    setChecked(new Set());
    setBatchConfirm(false);
  }

  function toggleManage() {
    if (!manage) {
      setChecked(new Set());
      setBatchConfirm(false);
      setConfirmCode(null);
      setChartCode(null);
    }
    setManage(!manage);
  }

  function toggleCheck(code: string) {
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  const allChecked = items.length > 0 && items.every((it) => checked.has(it.code));

  function toggleAll() {
    setChecked(allChecked ? new Set() : new Set(items.map((it) => it.code)));
  }

  const sorted = useMemo(() => {
    const arr = items.slice();
    const pct = (v: number | null) => (v === null ? -Infinity : v);
    const n = (v: number | null) => (v === null ? -Infinity : v);
    switch (sort) {
      case "change":
        return arr.sort((a, b) => pct(b.change_pct) - pct(a.change_pct));
      case "change_asc":
        return arr.sort((a, b) => pct(a.change_pct) - pct(b.change_pct));
      case "amount":
        return arr.sort((a, b) => n(b.amount) - n(a.amount));
      case "turnover":
        return arr.sort((a, b) => n(b.turnover_rate) - n(a.turnover_rate));
      default:
        return arr; // 服务端已按 sort_order 返回
    }
  }, [items, sort]);

  const up = items.filter((i) => (i.change_pct ?? 0) > 0).length;
  const down = items.filter((i) => (i.change_pct ?? 0) < 0).length;

  /** 点表头：同列再点一次切反序，点别列从头开始降序。 */
  function toggleSort(key: SortKey, opposite: SortKey) {
    setSort((cur) => (cur === key ? opposite : key));
  }

  return (
    <section className="mw-panel zone-watch" id="my-watch" aria-labelledby="mw-title">
      <header className="mw-head">
        <div className="mw-head-main">
          <div className="mw-kicker">My Watchlist</div>
          <h2 id="mw-title">
            我的自选<em>.</em>
          </h2>
        </div>
        <div className="mw-head-right">
          <div className="mw-stat">
            <span className="mw-stat-num">{items.length}</span>
            <span className="mw-stat-lbl">只</span>
          </div>
          {items.length > 0 && (
            <div className="mw-stat muted">
              <span className="mw-stat-num">
                {up}
                <i className="mw-slash">/</i>
                {down}
              </span>
              <span className="mw-stat-lbl">涨/跌</span>
            </div>
          )}
          <button
            type="button"
            className={`mw-add-btn ${pickerOpen ? "active" : ""}`}
            onClick={() => setPickerOpen((v) => !v)}
            aria-expanded={pickerOpen}
            aria-label={pickerOpen ? "收起全市场选股" : "从全市场选股加入自选"}
          >
            {pickerOpen ? <X /> : <ListFilter />}
            {/* 手机上横向空间只够两个字，宽屏用完整措辞 */}
            <span className="mw-add-full">{pickerOpen ? "收起" : "从全市场选"}</span>
            <span className="mw-add-short">{pickerOpen ? "收起" : "选股"}</span>
          </button>
          {items.length > 0 && (
            <button
              type="button"
              className={`mw-add-btn ${manage ? "active" : ""}`}
              onClick={toggleManage}
              aria-pressed={manage}
              aria-label={manage ? "退出批量管理" : "进入批量管理"}
            >
              {manage ? <X /> : <ListChecks />}
              <span className="mw-add-full">{manage ? "退出管理" : "批量管理"}</span>
              <span className="mw-add-short">{manage ? "退出" : "管理"}</span>
            </button>
          )}
        </div>
      </header>

      {pickerOpen && <StockPicker onClose={() => setPickerOpen(false)} />}

      {!pickerOpen && (
        <>
          {loading && items.length === 0 && (
            <div className="mw-skeleton">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="mw-skeleton-row" />
              ))}
            </div>
          )}

          {!loading && items.length === 0 && (
            <div className="mw-empty">
              <p>
                还没有自选股。点<strong>「从全市场选」</strong>按涨幅翻一遍全市场，
                也能在板块成分股、涨幅榜里直接点 <strong>+</strong> 加入。
              </p>
              <p className="mw-empty-sub">
                自选只存在你的账号下，与下方「盘后三条件扫描」互不影响。
              </p>
            </div>
          )}

          {items.length > 0 && (
            <>
              {manage && (
                <div className="mw-manage-bar">
                  <button type="button" className="mw-manage-all" onClick={toggleAll}>
                    <span className={`mw-check ${allChecked ? "on" : ""}`}>
                      {allChecked && <Check />}
                    </span>
                    {allChecked ? "取消全选" : "全选"}
                  </button>
                  <span className="mw-manage-count">
                    已选 {checked.size} / {items.length} 只
                  </span>
                  <div className="mw-manage-acts">
                    {batchConfirm ? (
                      <>
                        <span className="mw-warn">移出所选 {checked.size} 只？</span>
                        <button
                          type="button"
                          className="mw-confirm-yes"
                          onClick={() => void handleRemoveMany()}
                          disabled={pending || !checked.size}
                        >
                          移出
                        </button>
                        <button type="button" className="mw-confirm-no" onClick={() => setBatchConfirm(false)}>
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="mw-manage-del"
                        onClick={() => setBatchConfirm(true)}
                        disabled={!checked.size || pending}
                      >
                        <Trash2 />
                        移出所选
                      </button>
                    )}
                  </div>
                </div>
              )}

              <ul className={`mw-rows ${manage ? "manage" : ""}`}>
                <li className="mw-rows-head">
                  {manage ? (
                    <>
                      <button
                        type="button"
                        className="mw-check-btn"
                        onClick={toggleAll}
                        aria-label={allChecked ? "取消全选" : "全选"}
                      >
                        <span className={`mw-check ${allChecked ? "on" : ""}`}>
                          {allChecked && <Check />}
                        </span>
                      </button>
                      <span className="mw-c-name">证券</span>
                      <span aria-hidden />
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`mw-c-name ${sort === "manual" ? "sorted" : ""}`}
                        onClick={() => setSort("manual")}
                        title="按加入顺序"
                      >
                        证券
                        {sort === "manual" && <ArrowDown className="mw-hint-ico" />}
                      </button>
                      <span className="mw-c-price">现价</span>
                      <button
                        type="button"
                        className={`mw-c-pct ${sort.startsWith("change") ? "sorted" : ""}`}
                        onClick={() => toggleSort("change", "change_asc")}
                        title={SORT_LABEL[sort === "change" ? "change_asc" : "change"]}
                      >
                        涨跌幅
                        {sort === "change" && <ArrowDown className="mw-hint-ico" />}
                        {sort === "change_asc" && <ArrowUp className="mw-hint-ico" />}
                      </button>
                      <button
                        type="button"
                        className={`mw-c-turnover ${sort === "turnover" ? "sorted" : ""}`}
                        onClick={() => setSort("turnover")}
                        title="按换手率"
                      >
                        换手
                      </button>
                      <button
                        type="button"
                        className={`mw-c-amount ${sort === "amount" ? "sorted" : ""}`}
                        onClick={() => setSort("amount")}
                        title="按成交额"
                      >
                        成交额
                      </button>
                      <span className="mw-c-cap">市值</span>
                      <span className="mw-c-tools">操作</span>
                    </>
                  )}
                </li>

                {sorted.map((it) => {
                  const isConfirm = confirmCode === it.code;
                  const openChart = !manage && chartCode === it.code;
                  const isChecked = checked.has(it.code);
                  return (
                    <li
                      key={it.code}
                      className={`mw-row ${busy === it.code ? "busy" : ""} ${
                        isConfirm ? "confirming" : ""
                      } ${openChart ? "chart-open" : ""} ${hoverCode === it.code ? "hover" : ""} ${
                        manage && isChecked ? "checked" : ""
                      }`}
                      onMouseEnter={() => setHoverCode(it.code)}
                      onMouseLeave={() => setHoverCode(null)}
                    >
                      {manage ? (
                        <>
                          {/* 管理模式：整行即勾选，点名称与勾选框等效 */}
                          <button
                            type="button"
                            className="mw-check-btn"
                            role="checkbox"
                            aria-checked={isChecked}
                            aria-label={`选择 ${it.name}`}
                            onClick={() => toggleCheck(it.code)}
                          >
                            <span className={`mw-check ${isChecked ? "on" : ""}`}>
                              {isChecked && <Check />}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="mw-c-name mw-name-btn"
                            onClick={() => toggleCheck(it.code)}
                          >
                            <b className="mw-nm">{it.quote_name || it.name}</b>
                            <small className="mw-cd">{it.code}</small>
                          </button>
                          <span aria-hidden />
                        </>
                      ) : (
                        <>
                          {/* 点「名称 + 代码」展开 K 线。做成按钮而不是整行覆盖：
                              整行覆盖会和手机上的滚动手势冲突，也容易误触删除键。 */}
                          <button
                            type="button"
                            className="mw-c-name mw-name-btn"
                            onClick={() => setChartCode(openChart ? null : it.code)}
                            aria-expanded={openChart}
                            aria-label={`${openChart ? "收起" : "查看"} ${it.name} 的 K 线`}
                          >
                            <b className="mw-nm">{it.quote_name || it.name}</b>
                            <small className="mw-cd">{it.code}</small>
                            <ChevronRight className={`mw-nm-ico ${openChart ? "rot" : ""}`} />
                          </button>

                          <span className="mw-c-price num">{it.quoted ? fmtPrice(it.price) : "—"}</span>

                          <span className={`mw-c-pct num ${tone(it.change_pct)}`}>
                            <b>{it.quoted ? fmtPct(it.change_pct) : "—"}</b>
                            {it.quoted && it.change !== null && <small>{fmtPrice(it.change)}</small>}
                          </span>

                          <span className="mw-c-turnover num">
                            {it.turnover_rate === null ? "—" : `${fmtPrice(it.turnover_rate)}%`}
                          </span>
                          <span className="mw-c-amount num">{fmtAmount(it.amount)}</span>
                          <span className="mw-c-cap num">{fmtAmount(it.market_cap)}</span>

                          <span className="mw-c-tools" onClick={(e) => e.stopPropagation()}>
                            {isConfirm ? (
                              <span className="mw-confirm">
                                <button
                                  type="button"
                                  className="mw-confirm-yes"
                                  onClick={() => void handleRemove(it.code)}
                                  disabled={pending}
                                >
                                  移出
                                </button>
                                <button
                                  type="button"
                                  className="mw-confirm-no"
                                  onClick={() => setConfirmCode(null)}
                                >
                                  取消
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="mw-tool danger"
                                onClick={() => setConfirmCode(it.code)}
                                disabled={pending}
                                aria-label={`把 ${it.name} 移出自选`}
                                title="移出自选"
                              >
                                <Trash2 />
                              </button>
                            )}
                          </span>
                        </>
                      )}

                      {openChart && (
                        <KlinePanel
                          code={it.code}
                          name={it.quote_name || it.name}
                          onClose={() => setChartCode(null)}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {items.length > 0 && (
            <footer className="mw-foot">
              <span>
                行情{" "}
                {asOf ? new Date(asOf).toLocaleTimeString("zh-CN", { hour12: false }) : "—"} 更新
                {items[0]?.quote_time ? ` · 源时间 ${quoteStamp(items[0].quote_time)}` : ""}
              </span>
              <span className="mw-foot-right">
                {error && <span className="mw-warn">{error}</span>}
                <button
                  type="button"
                  className="mw-refresh"
                  onClick={() => void reload()}
                  disabled={pending}
                >
                  <RefreshCw className={pending ? "spin" : ""} />
                  刷新
                </button>
                <Link href="/sectors" className="mw-link">
                  去板块页加票
                </Link>
              </span>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
