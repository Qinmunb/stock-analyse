/**
 * 盘前作战台 Service Worker（纯 JS，无构建）。
 *
 * 目标只有一个：安装为 PWA 后，离线打开仍能看到上次的应用壳与数据。
 * 策略分三类：
 * - 导航请求：network-first，失败回退预缓存的 "/"（保证离线能开壳）；
 * - /api/*：network-first，成功响应写入运行时缓存；失败回退最近的缓存
 *   响应，并加 X-SW-Fallback: 1 头，让前端能识别这是过期数据；
 * - 其它同源静态资源：stale-while-revalidate（先用缓存立即渲染，后台刷新）。
 *
 * 缓存名带版本号：改策略或预缓存清单时递增 VERSION，
 * activate 阶段会自动清掉旧缓存，避免陈旧资源永远命中。
 */

const VERSION = "v1";
const PRECACHE = `pm-precache-${VERSION}`;
const RUNTIME = `pm-runtime-${VERSION}`;

// 预缓存清单：应用壳 + manifest + 图标（路径与 public/manifest.webmanifest 保持一致）
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PRECACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      // skipWaiting：新版本装好立即接管，不必等所有标签页关闭
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== PRECACHE && key !== RUNTIME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // 只接管 GET：POST/PATCH 等写操作绝不能被缓存
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // 跨域资源（行情 API 等）不接管，避免 CORS 响应进缓存出问题
  if (url.origin !== self.location.origin) return;

  // 1) 导航请求：network-first，离线回退缓存的首页壳
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match("/").then((fallback) => fallback || Response.error())
      )
    );
    return;
  }

  // 2) API 请求：network-first + 成功即缓存；失败回退缓存并标记 X-SW-Fallback
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(RUNTIME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (!cached) {
              // 没有任何缓存可用时给一个明确的 503 JSON，而不是让页面拿到网络错误
              return new Response(JSON.stringify({ error: "离线且无缓存数据" }), {
                status: 503,
                headers: { "Content-Type": "application/json", "X-SW-Fallback": "1" },
              });
            }
            // Response 头不可变，重建一个带标记头的响应，前端据此提示数据可能过期
            const headers = new Headers(cached.headers);
            headers.set("X-SW-Fallback", "1");
            return new Response(cached.body, {
              status: cached.status,
              statusText: cached.statusText,
              headers,
            });
          })
        )
    );
    return;
  }

  // 3) 其它同源静态资源：stale-while-revalidate
  event.respondWith(
    caches.open(RUNTIME).then(async (cache) => {
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      // 有缓存先秒回，同时后台刷新；没缓存就等网络结果
      return cached || network;
    })
  );
});
