"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { marketPhase, PHASE_LABEL } from "@/lib/market";

const NAV_ITEMS = [
  { href: "/", label: "盘前", en: "Briefing" },
  { href: "/watchlist", label: "自选", en: "Watchlist" },
  { href: "/sectors", label: "板块", en: "Sectors" },
];

export default function TopNav() {
  const pathname = usePathname();
  const [now, setNow] = useState<string>("--:--:--");
  const [live, setLive] = useState(false);

  async function signOut() {
    try {
      await fetch("/api/session", { method: "DELETE" });
    } finally {
      window.location.href = "/login";
    }
  }

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNow(
        [d.getHours(), d.getMinutes(), d.getSeconds()]
          .map((n) => String(n).padStart(2, "0"))
          .join(":")
      );
      setLive(marketPhase(d) === "trading");
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header className="nav">
      <div className="nav-inner">
        <Link href="/" className="brand" title="盘前作战台">
          盘前<em>.</em>
          <small>Pre-Market Terminal</small>
        </Link>

        <nav className="nav-links">
          {NAV_ITEMS.map(({ href, label, en }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`nav-link ${active ? "active" : ""}`}
                title={en}
              >
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="nav-right">
          <span className={`nav-live ${live ? "on" : ""}`}>
            <i />
            {live ? PHASE_LABEL.trading : "已收盘 / 待机"}
          </span>
          <span className="nav-clock">{now}</span>
          <Link href="/sectors" className="nav-cta">
            盘中监测
          </Link>
          <button type="button" className="nav-out" onClick={signOut} title="退出登录">
            退出
          </button>
        </div>
      </div>
    </header>
  );
}
