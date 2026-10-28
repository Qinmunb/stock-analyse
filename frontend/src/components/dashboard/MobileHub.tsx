"use client";

import Link from "next/link";
import {
  Newspaper,
  Sparkles,
  ArrowUpDown,
  Bookmark,
  Flame,
  ScanSearch,
} from "lucide-react";
import type { MarketOverview } from "@/types";

/**
 * 移动端枢纽（≤820px 显示，桌面 CSS 隐藏）。
 * ------------------------------------------------------------
 * 参考同花顺手机端的两个首屏模式：
 *   1. 涨跌家数比例条 —— 打开即知今天市场偏红还是偏绿，
 *      不用滚到 03 结构区才看到宽度；
 *   2. 金刚区 —— 快报/研判/结构/盘面/自选/板块 六个入口一屏直达，
 *      前四个是本页锚点（section-head 上的 id），后两个是路由。
 * 数据复用 useMarketOverview 的 overview，不额外发请求。
 */

const TILES = [
  { href: "#sec-news", label: "盘前快报", icon: Newspaper },
  { href: "#sec-verdict", label: "AI 研判", icon: Sparkles },
  { href: "/brief", label: "一页简报", icon: Newspaper },
  { href: "/watchlist", label: "我的自选", icon: Bookmark },
  { href: "/alerts", label: "自选预警", icon: ScanSearch },
  { href: "/review", label: "收盘复盘", icon: ArrowUpDown },
  { href: "/sectors", label: "板块热力", icon: Flame },
] as const;

function BreadthBar({
  overview,
  loading,
}: {
  overview: MarketOverview | null;
  loading: boolean;
}) {
  const b = overview?.breadth ?? null;

  if (loading && !b) {
    return (
      <div className="m-breadth" aria-hidden="true">
        <div className="skeleton" style={{ width: 96, height: 10 }} />
        <div className="skeleton" style={{ width: "100%", height: 8, marginTop: 12 }} />
      </div>
    );
  }
  if (!b) return null;

  const total = b.up + b.down + b.flat || 1;
  const pct = (n: number) => `${((n / total) * 100).toFixed(2)}%`;

  return (
    <div className="m-breadth">
      <div className="m-breadth-head">
        <span className="m-breadth-label">
          市场宽度 <em>UP / DOWN</em>
        </span>
        <span className="m-breadth-limits">
          涨停 <b className="up num">{b.limit_up}</b>
          <i>/</i>
          跌停 <b className="down num">{b.limit_down}</b>
        </span>
      </div>
      <div className="m-breadth-counts">
        <span className="up num">
          {b.up}
          <small>上涨</small>
        </span>
        <span className="flat num">
          {b.flat}
          <small>平盘</small>
        </span>
        <span className="down num">
          {b.down}
          <small>下跌</small>
        </span>
      </div>
      {/* 红涨绿跌比例条：三段宽度按家数占比，颜色沿主题变量 */}
      <div
        className="m-breadth-track"
        role="img"
        aria-label={`上涨 ${b.up} 家，平盘 ${b.flat} 家，下跌 ${b.down} 家`}
      >
        <i style={{ width: pct(b.up) }} />
        <i className="flat-seg" style={{ width: pct(b.flat) }} />
        <i style={{ width: pct(b.down) }} />
      </div>
    </div>
  );
}

export default function MobileHub({
  overview,
  loading,
}: {
  overview: MarketOverview | null;
  loading: boolean;
}) {
  return (
    <div className="m-hub">
      <BreadthBar overview={overview} loading={loading} />
      <nav className="m-grid" aria-label="快捷入口">
        {TILES.map(({ href, label, icon: Icon }) =>
          href.startsWith("#") ? (
            <a key={href} href={href} className="m-tile">
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </a>
          ) : (
            <Link key={href} href={href} className="m-tile">
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </Link>
          )
        )}
      </nav>
    </div>
  );
}
