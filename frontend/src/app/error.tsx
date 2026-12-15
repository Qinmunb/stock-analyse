"use client";

import { useEffect } from "react";

/**
 * 路由段错误边界。任何页面子树抛出渲染/水合错误时，不再整页白屏或卡死，
 * 而是给一个明确的「重试 / 刷新」出口。
 *
 * 发版后旧客户端请求到已下线的 chunk（ChunkLoadError）也走这里 —— 这类错误
 * 刷新一次就能拿到新构建，所以对 chunk 相关错误直接自动刷新一次（带防抖，避免循环）。
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const msg = `${error?.name || ""} ${error?.message || ""}`;
    const isChunk =
      /ChunkLoadError|Loading chunk .* failed|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
        msg
      );
    if (isChunk) {
      const KEY = "pm.chunkReloadAt";
      const last = Number(sessionStorage.getItem(KEY) || 0);
      if (Date.now() - last > 30000) {
        sessionStorage.setItem(KEY, String(Date.now()));
        window.location.reload();
      }
    }
  }, [error]);

  return (
    <div style={{ maxWidth: 560, margin: "12vh auto", padding: "0 20px", textAlign: "center" }}>
      <div style={{ fontSize: 13, letterSpacing: ".18em", opacity: 0.5, fontFamily: "var(--mono, monospace)" }}>
        SOMETHING BROKE
      </div>
      <h1 style={{ fontSize: 24, margin: "14px 0 8px" }}>页面渲染出错</h1>
      <p style={{ opacity: 0.7, lineHeight: 1.7, fontSize: 14 }}>
        通常是本站刚发布了新版本、而你当前标签页还停留在旧版本。刷新即可恢复。
      </p>
      {error?.digest && (
        <p style={{ opacity: 0.4, fontSize: 12, fontFamily: "var(--mono, monospace)" }}>错误码 {error.digest}</p>
      )}
      <div style={{ marginTop: 22, display: "flex", gap: 12, justifyContent: "center" }}>
        <button
          type="button"
          onClick={() => reset()}
          style={{ padding: "10px 20px", borderRadius: 10, border: "1px solid #ccc", background: "transparent", cursor: "pointer" }}
        >
          重试
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ padding: "10px 20px", borderRadius: 10, border: "none", background: "#f12f37", color: "#fff", cursor: "pointer" }}
        >
          刷新页面
        </button>
      </div>
    </div>
  );
}
