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
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    // 注册失败（如 http 环境、浏览器不支持）时静默降级，PWA 只是少了离线能力
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  return null;
}
