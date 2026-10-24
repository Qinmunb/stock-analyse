"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Search, X, Loader2, Check } from "lucide-react";
import { useStockSearch } from "@/hooks/useMyWatch";
import { useMyWatch } from "@/hooks/useMyWatch";

// 「加自选」的输入框。
//
// 交互要点（手机优先）：
// 1. 点开才展开输入框 —— 常驻一个输入框在自选面板里，手机竖屏会一直吃掉一行高度；
// 2. 输入即搜（防抖 260ms），支持代码 / 汉字 / 拼音首字母三种打法；
// 3. 已经在自选里的票在结果里标出来并禁点，避免「加了两次没反应」的错觉；
// 4. 加成功后输入框保留并把焦点留在原地，方便连续加几只。
//
// 键盘可达性：输入框回车加第一只，避免必须抬手点。Esc 关闭。

interface Props {
  /** 紧凑模式：用于卡片内，按钮更小 */
  compact?: boolean;
  /** 加成功后回调，供父组件做提示 */
  onAdded?: (name: string) => void;
}

export default function WatchSearch({ compact = false, onAdded }: Props) {
  const { items: mine, add, pending } = useMyWatch();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const { items: results, loading, error } = useStockSearch(open ? query : "");

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // 提示 2.5 秒后自己消失，不占用户的注意力
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 2500);
    return () => clearTimeout(t);
  }, [msg]);

  const owned = new Set(mine.map((m) => m.code));

  async function handleAdd(code: string, name: string) {
    const res = await add(code, name);
    if (res.ok) {
      setMsg({ kind: "ok", text: `已加入自选：${name}` });
      onAdded?.(name);
      setQuery("");
      inputRef.current?.focus();
    } else {
      setMsg({ kind: "err", text: res.error || "加入失败" });
    }
  }

  function close() {
    setOpen(false);
    setQuery("");
    setMsg(null);
  }

  if (!open) {
    return (
      <button
        type="button"
        className={compact ? "mw-add-btn sm" : "mw-add-btn"}
        onClick={() => setOpen(true)}
        title="搜索并加入自选"
      >
        <Plus />
        加自选
      </button>
    );
  }

  return (
    <div className="mw-search">
      <div className="mw-search-bar">
        <Search className="mw-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          className="mw-search-input"
          value={query}
          placeholder="代码 / 名称 / 拼音"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            if (e.key === "Enter" && results.length > 0 && !owned.has(results[0].code)) {
              void handleAdd(results[0].code, results[0].name);
            }
          }}
          /* 手机键盘的「搜索」键，避免只显示回车 */
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label="搜索股票代码或名称"
        />
        {loading && <Loader2 className="mw-spin" aria-hidden="true" />}
        <button type="button" className="mw-search-close" onClick={close} aria-label="关闭搜索">
          <X />
        </button>
      </div>

      {msg && <div className={`mw-toast ${msg.kind}`}>{msg.text}</div>}

      {query.trim() && (
        <ul className="mw-results">
          {results.length === 0 && !loading && (
            <li className="mw-result-empty">
              {error ? `搜索暂不可用（${error}），可直接输入 6 位代码后回车` : "没有匹配的 A 股"}
            </li>
          )}
          {results.map((r) => {
            const has = owned.has(r.code);
            return (
              <li key={r.code}>
                <button
                  type="button"
                  className={`mw-result ${has ? "owned" : ""}`}
                  disabled={has || pending}
                  onClick={() => void handleAdd(r.code, r.name)}
                >
                  <span className="mw-result-main">
                    <b>{r.name}</b>
                    <small>
                      {r.code} · {r.market}
                    </small>
                  </span>
                  <span className="mw-result-act">
                    {has ? (
                      <>
                        <Check />
                        已在自选
                      </>
                    ) : (
                      <Plus />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!query.trim() && (
        <p className="mw-search-hint">
          输入股票代码、名称或拼音首字母，例如 <code>600519</code>、<code>茅台</code>、
          <code>gzmt</code>
        </p>
      )}
    </div>
  );
}
