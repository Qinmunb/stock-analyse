"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, BellRing, History, LayoutGrid, Newspaper, SlidersHorizontal, Star, Sunrise } from "lucide-react";
import ThemePicker from "./ThemePicker";

const NAV_ITEMS = [
  { href: "/", label: "盘前", en: "Briefing", Icon: Sunrise },
  { href: "/brief", label: "简报", en: "Morning Brief", Icon: Newspaper },
  { href: "/alerts", label: "预警", en: "Alerts", Icon: BellRing },
  { href: "/review", label: "复盘", en: "Review", Icon: History },
  { href: "/watchlist", label: "自选", en: "Watchlist", Icon: Star },
  { href: "/screen", label: "筛选", en: "Screen", Icon: SlidersHorizontal },
  { href: "/sectors", label: "板块", en: "Sectors", Icon: LayoutGrid },
];

/**
 * 头部第二层：品牌 + 分段导航 + 操作区。
 * 时钟、交易阶段与倒计时在第一层（QuoteTape 的时间轴）里，这里不再重复。
 */
export default function TopNav() {
  const pathname = usePathname();
  const [me, setMe] = useState<{ username: string; role: string } | null>(null);

  // 通知权限状态。SSR 阶段没有 Notification，初始值固定为 "default"，
  // 挂载后再读真实值，保证首帧服务端/客户端渲染一致（不闪 hydration 警告）。
  const [notifyPerm, setNotifyPerm] = useState<NotificationPermission | "unsupported">("default");

  useEffect(() => {
    if (typeof Notification === "undefined") {
      setNotifyPerm("unsupported");
      return;
    }
    setNotifyPerm(Notification.permission);
    // 用户可能在浏览器设置里手动改权限，回到页面时同步一次
    const onVisible = () => {
      if (!document.hidden) setNotifyPerm(Notification.permission);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // requestPermission 必须由用户手势触发（浏览器强制），所以放在铃铛点击里，
  // 而不是页面加载时自动弹——自动弹会被浏览器直接拒掉且打扰用户。
  async function requestNotify() {
    if (typeof Notification === "undefined") return;
    try {
      const result = await Notification.requestPermission();
      setNotifyPerm(result);
    } catch {
      // 老版本 Safari 的 requestPermission 是回调式，Promise 化会抛错；静默忽略
    }
  }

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

  return (
    <header className="nav">
      <div className="nav-inner">
        <Link href="/" className="brand" title="盘前作战台">
          <span className="brand-mark" aria-hidden>
            盘
          </span>
          盘前<em>.</em>
          <small>Pre-Market Terminal</small>
        </Link>

        <nav className="nav-links" aria-label="主导航">
          {NAV_ITEMS.map(({ href, label, en, Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`nav-link ${active ? "active" : ""}`}
                title={en}
                aria-current={active ? "page" : undefined}
              >
                <Icon aria-hidden />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="nav-right">
          <Link href="/sectors" className="nav-cta">
            盘中监测
          </Link>
          {notifyPerm !== "unsupported" && (
            <button
              type="button"
              className="nav-icon"
              onClick={requestNotify}
              aria-label="开启预警系统通知"
              title={
                notifyPerm === "granted"
                  ? "系统通知已开启"
                  : notifyPerm === "denied"
                    ? "通知已被拒绝，请到浏览器「网站设置 / 通知」中允许本站"
                    : "点击开启预警系统通知"
              }
            >
              <Bell aria-hidden />
              {notifyPerm === "granted" && <span className="nav-dot" aria-hidden />}
            </button>
          )}
          <ThemePicker />
          {me && (
            <span className="nav-user" title={`${me.username}${me.role === "admin" ? " · 管理员" : ""}`}>
              <b aria-hidden>{me.username.slice(0, 1).toUpperCase()}</b>
              <span className="nav-user-name">{me.username}</span>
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
