"use client";

import Link from "next/link";
import { ArrowUpRight, Plus } from "lucide-react";
import { useMyWatch } from "@/hooks/useMyWatch";
import { fmtPct, fmtPrice, tone } from "@/lib/market";

// 首页「04 盘面」里的自选摘要卡。
//
// 首页不展开完整表格：那里是"扫一眼今天自己的票怎么样"，点进去才是管理。
// 所以只给前 5 只 + 涨跌色，剩下的折成「还有 N 只」。
//
// 手机上的价值：不用进自选页就能看到自己票的当日表现，省一次跳转。

export default function WatchCard() {
  const { items, loading, error } = useMyWatch();

  if (loading && items.length === 0) {
    return (
      <div className="wc-skeleton">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="wc-skeleton-row" />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="wc-empty">
        <p>
          还没有自选股。可以在自选页搜索添加，或在板块成分股、涨幅榜里点 <strong>+</strong> 加入。
        </p>
        <Link href="/watchlist" className="ghost-btn wc-empty-btn">
          <Plus />
          去加自选
        </Link>
      </div>
    );
  }

  const top = items.slice(0, 5);
  const rest = items.length - top.length;

  return (
    <div className="wc">
      <ul className="wc-list">
        {top.map((it) => (
          <li key={it.code}>
            <span className="wc-name">
              <b>{it.quote_name || it.name}</b>
              <small>{it.code}</small>
            </span>
            <span className="wc-price num">{it.quoted ? fmtPrice(it.price) : "—"}</span>
            <span className={`wc-pct num ${tone(it.change_pct)}`}>
              {it.quoted ? fmtPct(it.change_pct) : "—"}
            </span>
          </li>
        ))}
      </ul>
      <div className="wc-foot">
        <Link href="/watchlist" className="wc-more">
          {rest > 0 ? `还有 ${rest} 只` : "管理自选"}
          <ArrowUpRight />
        </Link>
        {error && <span className="mw-warn">{error}</span>}
      </div>
    </div>
  );
}
