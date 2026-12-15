import type { Metadata, Viewport } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./globals.css";
import "./mobile.css";
import "./screen.css";
import MainLayout from "@/components/layout/MainLayout";
import ThemeSync from "@/components/layout/ThemeSync";
import BuildVersionGuard from "@/components/layout/BuildVersionGuard";

// 读取本次构建的 BUILD_ID，随 HTML 一起下发，作为前端「构建版本守卫」的比较基准。
// 构建期 prerender 时 .next/BUILD_ID 已生成；读不到就退回 "unknown"（守卫自动禁用）。
function currentBuildId(): string {
  try {
    return readFileSync(join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim() || "unknown";
  } catch {
    return "unknown";
  }
}

export const metadata: Metadata = {
  title: "覃花顺 — A 股行情与盘前研判",
  description: "A股盘前财经新闻聚合、AI研判、盘中板块监测与盘后自选筛选",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "覃花顺",
    statusBarStyle: "black-translucent",
  },
};

/* viewport 单独导出（Next 13+ 约定）：
   viewportFit:cover 让 standalone 模式可以铺满刘海屏，
   theme-color 的初始值在这里给，之后 applyTheme 会按主题动态改写。 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f12f37",
};

/**
 * 首帧前把 data-theme 写到 <html> 上，避免「先闪一下默认主题再跳到目标主题」。
 * 内联脚本在 SSR HTML 里按文档序同步执行，放在 body 第一个子元素
 * 一定先于任何可见内容绘制。
 * 只做两件事：读 localStorage → 合法就用，否则落回全站默认（墨雾）。
 * 主题清单与 lib/theme.ts 的 THEMES 保持同步（这里不能 import 客户端模块，
 * 脚本必须是自包含字符串）。若将来在 PAGE_THEMES 里恢复「每页一套主题」，
 * 这里也要加回路径表，否则首帧会闪。
 */
const THEME_BOOT = `(function(){try{var s=localStorage.getItem("pm.theme");var ids=["ths","mist","aurum","starry","pearl","lagoon","sakura"];document.documentElement.dataset.theme=s&&s!=="auto"&&ids.indexOf(s)>-1?s:"ths"}catch(e){document.documentElement.dataset.theme="ths"}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full" data-theme="ths">
      <body className="min-h-full antialiased">
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <ThemeSync />
        <BuildVersionGuard buildId={currentBuildId()} />
        <MainLayout>{children}</MainLayout>
      </body>
    </html>
  );
}
