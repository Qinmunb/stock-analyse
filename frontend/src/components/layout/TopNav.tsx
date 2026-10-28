"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { marketPhase, PHASE_LABEL } from "@/lib/market";
import ThemePicker from "./ThemePicker";

const NAV_ITEMS = [
  { href: "/", label: "盘前", en: "Briefing" },
  { href: "/brief", label: "简报", en: "Morning Brief" },
  { href: "/alerts", label: "预警", en: "Alerts" },
  { href: "/review", label: "复盘", en: "Review" },
  { href: "/watchlist", label: "自选", en: "Watchlist" },
  { href: "/screen", label: "筛选", en: "Screen" },
  { href: "/sectors", label: "板块", en: "Sectors" },
];

export default function TopNav() {
  const pathname = usePathname();
  const [now, setNow] = useState<string>("--:--:--");
  const [live, setLive] = useState(false);

  const [me, setMe] = useState<{ username: string; role: string } | null>(null);

  useEffect(() => {
    // 顶栏显示当前登录者。/api/session 在未登录时返回 401，这里静默吞掉。
    fetch("/api/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.user) setMe(d.user);
      })
      .catch(() => {});
  }, []);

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
          <ThemePicker />
          <Link href="/sectors" className="nav-cta">
            盘中监测
          </Link>
          {me && (
            <span className="nav-user" title={`${me.username}${me.role === "admin" ? " · 管理员" : ""}`}>
              {me.username}
              {me.role === "admin" && <i>ADMIN</i>}
            </span>
          )}
          <button type="button" className="nav-out" onClick={signOut} title="退出登录">
            退出
          </button>
        </div>
      </div>
    </header>
  );
}
