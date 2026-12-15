"use client";

import { useEffect } from "react";

/**
 * 根级错误边界：连根 layout 都渲染失败时（极端情况）兜底，避免纯白屏。
 * 它替换的是 <html>/<body>，所以必须自带完整文档结构。
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // eslint-disable-next-line no-console
    console.error("[global-error]", error);
  }, [error]);

  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, sans-serif" }}>
        <div style={{ maxWidth: 560, margin: "12vh auto", padding: "0 20px", textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 10px" }}>应用加载出错</h1>
          <p style={{ opacity: 0.7, lineHeight: 1.7, fontSize: 14 }}>
            请刷新页面重试。如果反复出现，可能是网络或新版本发布导致的临时现象。
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ marginTop: 20, padding: "10px 20px", borderRadius: 10, border: "none", background: "#f12f37", color: "#fff", cursor: "pointer" }}
          >
            刷新页面
          </button>
        </div>
      </body>
    </html>
  );
}
