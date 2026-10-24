"use client";

import MyWatchPanel from "@/components/watch/MyWatchPanel";

/**
 * 自选页 —— 只做一件事：自己加的票，随时增删。
 *
 * 2026-10-24 拆分：原「盘后筛选」标签页独立成 /screen（三条件扫描、
 * 漏斗与板块参考都在那边）。这页去掉标签结构，直接落清单，
 * 用户进来第一屏就是自己的票。
 */
export default function WatchlistPage() {
  return (
    <div className="page-wrap">
      <section className="page-head">
        <div>
          <div className="kicker">Watchlist · 自选</div>
          <h1>
            自己的票，<em>随时增删</em>。
          </h1>
        </div>
      </section>

      <MyWatchPanel />
    </div>
  );
}
