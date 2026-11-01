"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, Bookmark, LayoutGrid, NotebookPen, SlidersHorizontal, TrendingUp, UserRound, X } from "lucide-react";
import ThemePicker from "./ThemePicker";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";

// 手机端底部主导航。
//
// 为什么另做一个而不是复用顶栏：单手拇指区只在屏幕下方三分之一，顶部导航在
// 6 寸以上的机器上够不到。而顶栏在 ≤560px 已经只剩品牌，和底部条不重复。
//
// 页签 = 全部六个路由页 + 「我的」弹层按钮。曾经只放 4 个页签、把筛选/板块
// 收进「我的」弹层，实测用户找不到（"筛选居然在我的里面"）——底部条是手机上
// 唯一的主导航，功能页一个都不能藏。7 个页签在 390px 上每格 55px，仍高于
// 44px 的触控下限；更窄的机器靠两字标签 + 小图标撑住。
//
// 选中态是强调色 + 一条短横线 + 字重，三重编码，不靠颜色单独表意。

const TABS = [
  { href: "/", label: "盘前", icon: NotebookPen },
  { href: "/watchlist", label: "自选", icon: Bookmark },
  { href: "/screen", label: "筛选", icon: SlidersHorizontal },
  { href: "/sectors", label: "板块", icon: LayoutGrid },
  { href: "/alerts", label: "预警", icon: Bell },
  { href: "/review", label: "复盘", icon: TrendingUp },
] as const;

interface Me {
  username: string;
  role: string;
}

/** 「我的」弹层：账号 / 服务状态 / 配色 / 退出。 */
function MeSheet({ onClose }: { onClose: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ok, setOk] = useState<boolean | null>(null);
  const { canInstall, installed, ios, install } = useInstallPrompt();
  const [installedDone, setInstalledDone] = useState(false);

  useEffect(() => {
    // 打开弹层时才查询账号与服务状态，平时不打这两个接口
    fetch("/api/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.user && setMe(d.user))
      .catch(() => {});
    fetch("/api/health")
      .then((r) => setOk(r.ok))
      .catch(() => setOk(false));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function signOut() {
    try {
      await fetch("/api/session", { method: "DELETE" });
    } finally {
      window.location.href = "/login";
    }
  }

  return (
    <div className="me-mask" onClick={onClose} role="dialog" aria-modal="true" aria-label="我的">
      {/* 阻断冒泡：点内容区不该关掉弹层 */}
      <div className="me-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="me-head">
          <span className="me-brand">
            盘前<em>.</em>
            <small>PRE-MARKET TERMINAL</small>
          </span>
          <button type="button" className="me-close" onClick={onClose} aria-label="关闭">
            <X />
          </button>
        </div>

        <div className="me-rows">
          <div className="me-row">
            <span className="me-label">页面</span>
            {/* 筛选 / 板块已经在底部页签里，这里只留没有页签的简报 */}
            <span className="me-value me-links">
              <Link href="/brief">盘前简报</Link>
            </span>
          </div>
          <div className="me-row">
            <span className="me-label">账号</span>
            <span className="me-value">
              {me ? (
                <>
                  {me.username}
                  {me.role === "admin" && <i>ADMIN</i>}
                </>
              ) : (
                "未登录"
              )}
            </span>
          </div>
          <div className="me-row">
            <span className="me-label">服务</span>
            <span className="me-value">
              <span className="data-pulse" />
              {ok === null ? "检测中" : ok ? "在线" : "未连接"}
            </span>
          </div>
          <div className="me-row">
            <span className="me-label">配色</span>
            {/* 复用顶栏同一颗主题切换器；弹层里不再叠一层弹层 */}
            <span className="me-value">
              <ThemePicker />
            </span>
          </div>
          {canInstall && (
            <div className="me-row">
              <span className="me-label">应用</span>
              <span className="me-value">
                {ios ? (
                  <small className="me-install-hint">Safari 分享 → 添加到主屏幕</small>
                ) : (
                  <button
                    type="button"
                    className="me-install"
                    onClick={() => install().then((done) => done && setInstalledDone(true))}
                  >
                    {installedDone || installed ? "已安装 ✓" : "安装应用"}
                  </button>
                )}
              </span>
            </div>
          )}
        </div>

        <button type="button" className="me-out" onClick={signOut}>
          退出登录
        </button>
        <p className="me-foot">数据仅供研究参考，不构成投资建议</p>
      </div>
    </div>
  );
}

export default function BottomNav() {
  const pathname = usePathname();
  const [meOpen, setMeOpen] = useState(false);

  return (
    <>
      <nav className="bnav" aria-label="主导航">
        {TABS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              className={`bnav-item ${active ? "active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          className={`bnav-item ${meOpen ? "active" : ""}`}
          onClick={() => setMeOpen(true)}
          aria-haspopup="dialog"
        >
          <UserRound aria-hidden="true" />
          <span>我的</span>
        </button>
      </nav>
      {meOpen && <MeSheet onClose={() => setMeOpen(false)} />}
    </>
  );
}
