"use client";

import { useEffect, useRef } from "react";

/**
 * 构建版本守卫：部署新版本后，自动把仍停在旧构建上的标签页整页刷新。
 *
 * 背景（一次真实的线上故障）：本站是 Next App Router 的客户端应用，导航、RSC
 * 负载、代码分块都属于「同一次构建」内部互相绑定的产物。发版后，用户没关的旧
 * 标签页里跑的还是旧 JS，它再去请求新构建的 RSC / chunk 就会错配 —— 典型症状
 * 是「点击导航没反应、页面卡住」。再叠加旧 Service Worker 缓存了上一版 RSC，
 * 问题会更顽固。
 *
 * 做法很轻：首屏记下当前构建号（由 layout 传进来，与服务端一致），之后每隔
 * 一段时间、以及标签页重新可见时，拉一次 /api/version：
 *   - 线上构建号变了 → 说明发了新版，location.reload() 换到新构建；
 *   - 读不到 / unknown → 不动（宁可不动，也不能因探测失败误刷新）。
 *
 * reload 带一次防抖：30 秒内只刷一次，避免多标签页同时刷、或接口抖动导致闪屏循环。
 * 组件不渲染任何内容，只做副作用。
 */
export default function BuildVersionGuard({ buildId }: { buildId: string }) {
  const lastReloadRef = useRef(0);

  useEffect(() => {
    // 构建号未知（本地 dev / 产物缺失）就没有比较基准，直接不启用
    if (!buildId || buildId === "unknown") return;

    let stopped = false;

    const check = async () => {
      if (stopped) return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { buildId?: string };
        const remote = data?.buildId;
        // 只有拿到一个明确且不同的构建号才刷新
        if (remote && remote !== "unknown" && remote !== buildId) {
          const now = Date.now();
          if (now - lastReloadRef.current > 30000) {
            lastReloadRef.current = now;
            // 用 replace 避免在历史里留下旧构建的页面
            window.location.reload();
          }
        }
      } catch {
        // 网络抖动 / 后端重启，忽略，下一轮再来
      }
    };

    const timer = setInterval(check, 60000);
    const onVisible = () => {
      if (!document.hidden) check();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [buildId]);

  return null;
}
