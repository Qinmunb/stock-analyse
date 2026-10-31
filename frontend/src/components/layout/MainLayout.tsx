"use client";

import { usePathname } from "next/navigation";
import TopNav from "./TopNav";
import QuoteTape from "./QuoteTape";
import BottomNav from "./BottomNav";
import SwRegister from "./SwRegister";
import AlertNotifier from "./AlertNotifier";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  // 登录页不要行情跑马灯和导航：那时候还没通过密码，
  // 这些组件去打 API 只会拿到一串 401，白白制造一堆控制台报错。
  const bare = usePathname() === "/login";
  if (bare) return <>{children}</>;

  return (
    <div className="app-shell">
      <QuoteTape />
      <TopNav />
      <main className="app-main">{children}</main>
      <footer className="site-foot">
        <span>
          盘前<em>.</em>
          <small>PRE-MARKET TERMINAL</small>
        </span>
        <span className="muted">数据仅供研究参考，不构成投资建议</span>
      </footer>
      {/* 只在窄屏显示（CSS 控制），所以放在主导航之后也不影响桌面端阅读顺序 */}
      <BottomNav />
      {/* 无 UI 的全局副作用组件：SW 注册（离线壳）+ 预警系统通知轮询 */}
      <SwRegister />
      <AlertNotifier />
    </div>
  );
}