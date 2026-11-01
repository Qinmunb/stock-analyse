"use client";

import { useEffect } from "react";

/**
 * Service Worker 注册器。
 *
 * 只在 production 注册：dev 下 Next 的热更新产物 URL 每次都变，
 * SW 缓存会命中过期 chunk，导致改代码后页面行为诡异且难排查。
 * 组件本身不渲染任何内容，只负责副作用。
 */
export default function SwRegister() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      // 开发态不注册，但要把上一次 production 残留的 SW 注销掉：它仍会接管
      // 同源请求（导航回退缓存壳、API 失败回退缓存），表现为「接口返回页面
      // 而不是 JSON」「改代码不生效」这类极难排查的怪象。
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((r) => r.unregister().catch(() => {})))
        .catch(() => {});
      return;
    }
    // 注册失败（如 http 环境、浏览器不支持）时静默降级，PWA 只是少了离线能力
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  return null;
}
