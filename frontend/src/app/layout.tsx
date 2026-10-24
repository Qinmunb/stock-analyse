import type { Metadata, Viewport } from "next";
import "./globals.css";
import MainLayout from "@/components/layout/MainLayout";
import ThemeSync from "@/components/layout/ThemeSync";

export const metadata: Metadata = {
  title: "盘前作战台 — A股盘前智能看板",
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
    title: "盘前",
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
  themeColor: "#0a0a0b",
};

/**
 * 首帧前把 data-theme 写到 <html> 上，避免「先闪默认黑金再跳到目标主题」。
 * 内联脚本在 SSR HTML 里按文档序同步执行，放在 body 第一个子元素
 * 一定先于任何可见内容绘制。
 * 只做三件事：读 localStorage → auto 则按路径查默认主题 → 写 dataset。
 * 路径表与 lib/theme.ts 的 PAGE_THEMES 保持同步（这里不能 import 客户端
 * 模块，脚本必须是自包含字符串）。
 */
const THEME_BOOT = `(function(){try{var s=localStorage.getItem("pm.theme");var m={"/":"aurum","/watchlist":"pearl","/screen":"sakura","/sectors":"starry","/login":"lagoon"};var t=s&&s!=="auto"&&["aurum","starry","pearl","lagoon","sakura"].indexOf(s)>-1?s:(m[location.pathname]||"aurum");document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="aurum"}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full" data-theme="aurum">
      <body className="min-h-full antialiased">
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <ThemeSync />
        <MainLayout>{children}</MainLayout>
      </body>
    </html>
  );
}
