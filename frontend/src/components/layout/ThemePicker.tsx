"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, Droplet } from "lucide-react";
import { applyTheme, pageTheme, THEMES, THEME_STORAGE_KEY, type ThemeId } from "@/lib/theme";

/**
 * 主题切换器。
 * 「跟随页面」= 每页用自己的默认主题（auto，不写存储）；
 * 选定任意主题 = 全站锁定（localStorage: pm.theme）。
 * 颜色切换由 globals.css 的 [data-theme] 变量块完成，这里只搬 data-theme。
 *
 * variant:
 *   nav      —— 嵌在顶栏 nav-right 里（桌面与手机都在）
 *   floating —— 登录页没有导航栏，浮动在右下角
 */
export default function ThemePicker({ variant = "nav" }: { variant?: "nav" | "floating" }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // null = 尚未从 localStorage 读到（SSR 首帧），读到的值是 ThemeId 或 "auto"
  const [saved, setSaved] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSaved(localStorage.getItem(THEME_STORAGE_KEY) ?? "auto");
  }, []);

  // auto 模式下当前生效的主题随路由变化，勾选标记要跟着走
  const effective: ThemeId = saved && saved !== "auto" ? (saved as ThemeId) : pageTheme(pathname);

  const pick = useCallback(
    (choice: ThemeId | "auto") => {
      if (choice === "auto") {
        localStorage.removeItem(THEME_STORAGE_KEY);
        applyTheme(pageTheme(pathname));
      } else {
        localStorage.setItem(THEME_STORAGE_KEY, choice);
        applyTheme(choice);
      }
      setSaved(choice);
      setOpen(false);
    },
    [pathname]
  );

  // 点外面 / Esc 关闭。挂 pointerdown 而不是 click：菜单展开时先收到
  // 自己按钮的 click 会立刻开又关，pointerdown 在按钮 handler 之前拦截更稳。
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div className={`tp ${variant === "floating" ? "tp-floating" : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`tp-btn ${open ? "on" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="切换主题"
      >
        <Droplet aria-hidden />
        <span className="tp-btn-label">主题</span>
      </button>

      {open && (
        <div className="tp-menu" role="listbox" aria-label="主题">
          <p className="tp-menu-kicker">配色 · Theme</p>
          <button
            type="button"
            className={`tp-opt ${saved === "auto" || saved === null ? "on" : ""}`}
            onClick={() => pick("auto")}
            role="option"
            aria-selected={saved === "auto" || saved === null}
          >
            <span className="tp-swatch tp-swatch-auto" aria-hidden>
              <i style={{ background: THEMES[0].swatch[1] }} />
              <i style={{ background: THEMES[1].swatch[1] }} />
              <i style={{ background: THEMES[2].swatch[1] }} />
              <i style={{ background: THEMES[3].swatch[1] }} />
              <i style={{ background: THEMES[4].swatch[1] }} />
            </span>
            <span className="tp-opt-text">
              <b>跟随页面</b>
              <small>每页一套默认配色</small>
            </span>
            {saved === "auto" && <Check className="tp-check" aria-hidden />}
          </button>
          {THEMES.map((t) => {
            const on = saved === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`tp-opt ${on ? "on" : ""}`}
                onClick={() => pick(t.id)}
                role="option"
                aria-selected={on}
              >
                <span className="tp-swatch" aria-hidden>
                  <i style={{ background: t.swatch[0], boxShadow: `inset 0 0 0 1px rgba(var(--ink-rgb), .18)` }} />
                  <i style={{ background: t.swatch[1] }} />
                </span>
                <span className="tp-opt-text">
                  <b>{t.name}</b>
                  <small>{t.hint}</small>
                </span>
                {on && <Check className="tp-check" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
