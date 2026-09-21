"use client";

import Sidebar from "./Sidebar";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main ml-[74px]">
        <header className="topbar">
          <div className="brand-mark"><span className="text-lg">盘前作战台</span></div>
          <div className="topbar-tools"><span>数据仅供研究参考</span><span className="topbar-time">A-SHARE / PRE-MARKET</span></div>
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}
