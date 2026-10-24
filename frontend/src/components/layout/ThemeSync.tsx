"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { applyTheme, resolveTheme, THEME_STORAGE_KEY } from "@/lib/theme";

/**
 * 主题随路由联动。
 * 首帧的 data-theme 由 layout.tsx 里的内联脚本写好（防闪烁），
 * 这里只负责「auto 模式下客户端导航换页时换主题」：
 * <Link> 跳转不走服务端，内联脚本不会再跑。
 * 手动锁定主题时本组件读到非 auto 的存储值会原样写回，等于无操作。
 */
export default function ThemeSync() {
  const pathname = usePathname();
  useEffect(() => {
    applyTheme(resolveTheme(localStorage.getItem(THEME_STORAGE_KEY), pathname));
  }, [pathname]);
  return null;
}
