/**
 * 多主题系统 · 核心定义
 * ------------------------------------------------------------
 * 背景：全站此前只有一套「黑金终端」配色，所有页面长得一样，长时间使用
 * 审美疲劳。现在每个页面默认一套主题（颜色气质不同但排版语言一致），
 * 顶栏的主题切换器可以手动锁定任意主题（localStorage 全站生效）。
 *
 * 三处协作：
 *   1. layout.tsx 里的内联脚本 —— 首帧前把 data-theme 写到 <html> 上，
 *      避免刷新时先闪一下默认主题再跳变（FOUC）。
 *   2. ThemeSync —— 监听路由变化，auto 模式下换页即换主题。
 *   3. ThemePicker —— 手动选择，写 localStorage 并立即生效。
 *
 * 主题只换颜色变量（globals.css 的 [data-theme="…"] 块），
 * 不动排版、不动红涨绿跌的语义口径。
 */

export const THEME_STORAGE_KEY = "pm.theme";

export type ThemeId = "aurum" | "starry" | "pearl" | "lagoon" | "sakura";

export interface ThemeMeta {
  id: ThemeId;
  /** 中文名（切换器里显示） */
  name: string;
  /** 一句话气质描述（切换器里的小注） */
  hint: string;
  /** swatch 色对：[底色, 强调色]，切换器里的色卡 */
  swatch: [string, string];
  dark: boolean;
}

export const THEMES: ThemeMeta[] = [
  {
    id: "aurum",
    name: "鎏金黑",
    hint: "编辑部终端原味",
    swatch: ["#0a0a0b", "#c9a962"],
    dark: true,
  },
  {
    id: "starry",
    name: "星空紫",
    hint: "薰衣草夜空",
    swatch: ["#0c0a16", "#a78bfa"],
    dark: true,
  },
  {
    id: "pearl",
    name: "珍珠白",
    hint: "暖纸面配古铜",
    swatch: ["#f6f4ee", "#8a6c20"],
    dark: false,
  },
  {
    id: "lagoon",
    name: "深海蓝",
    hint: "钢青月光海",
    swatch: ["#070d15", "#56a8dc"],
    dark: true,
  },
  {
    id: "sakura",
    name: "晨樱粉",
    hint: "暖粉纸配玫瑰",
    swatch: ["#faf5f4", "#b04a75"],
    dark: false,
  },
];

/** 页面 → 默认主题。auto 模式下「不同页面不同颜色」就靠这张表。 */
export const PAGE_THEMES: Record<string, ThemeId> = {
  "/": "aurum",
  "/watchlist": "pearl",
  "/screen": "sakura",
  "/sectors": "starry",
  "/login": "lagoon",
};

export function pageTheme(pathname: string): ThemeId {
  return PAGE_THEMES[pathname] ?? "aurum";
}

/**
 * 由存储值 + 当前路径解析出应生效的主题。
 * @param saved localStorage 里的值：ThemeId 或 "auto"（或空）
 */
export function resolveTheme(saved: string | null, pathname: string): ThemeId {
  if (saved && saved !== "auto" && THEMES.some((t) => t.id === saved)) {
    return saved as ThemeId;
  }
  return pageTheme(pathname);
}

/** 把主题应用到 <html data-theme>。切换器与 ThemeSync 共用这一个入口。
 *  同时同步 <meta name="theme-color">（安卓状态栏 / PWA 窗口顶栏的底色），
 *  值取该主题 swatch 的底色，与 [data-theme] 块的 --bg 保持一致。 */
export function applyTheme(theme: ThemeId) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  const bg = THEMES.find((t) => t.id === theme)?.swatch[0];
  if (meta && bg) meta.setAttribute("content", bg);
}
