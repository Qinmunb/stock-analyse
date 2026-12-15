/**
 * 盘前作战台 Service Worker（纯 JS，无构建）。
 *
 * 目标：安装为 PWA 后，离线打开仍能看到上次的应用壳；联网时绝不返回过期内容。
 *
 * 策略分四类：
 * - RSC 导航负载（App Router 客户端导航发的 ??_rsc= 请求）：**直接放行、不缓存**。
 *   这是 v2 的核心 bug —— Next 的 RSC 负载属于「同一次构建内部绑定」的产物，
 *   一旦被 SW 缓存，发版后旧 RSC 会立刻回给新构建，模块对不上就卡死/点不动。
 * - 导航请求：network-first，带超时；失败才回退预缓存的 "/"（保证离线能开壳）。
 * - /api/*：network-first，成功写运行时缓存；失败回退缓存并加 X-SW-Fallback: 1。
 * - 其它同源静态资源（_next/static 下的 js/css/字体、图标、manifest）：
 *   stale-while-revalidate，且**只缓存 200 basic 的响应**，避免把错误页缓存住。
 *
 * 缓存名带版本号：改策略或预缓存清单时递增 VERSION，activate 会清掉所有旧缓存
 * （包括上一版残留的 pm-runtime-v2，里面存着一堆过期 RSC/chunk）。
 */

const VERSION = "v4";
const PRECACHE = `pm-precache-${VERSION}`;
const RUNTIME = `pm-runtime-${VERSION}`;

// 导航/静态资源的超时阈值：超过就当作网络失败，回退缓存，绝不无限等（v2 无超时，
// 弱网下会把导航挂死，表现成「点了没反应」）。
// v4：**不再给 /api/* 套这个 8 秒** —— 全市场扫描、盘前快照这类合法慢接口本来
// 就要 30~90 秒，前端 fetchBackend 自带 AbortController 超时（90~200s），
// SW 再掐 8 秒只会把正常请求误杀成 503「离线且无缓存数据」。
const NET_TIMEOUT = 8000;

// 预缓存清单：应用壳 + manifest + 图标（路径与 public/manifest.webmanifest 保持一致）
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
];

/** 给任意 promise 套一个超时；超时 reject，交给上层回退逻辑。 */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("sw-timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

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
          // 只保留当前版本的 PRECACHE / RUNTIME，其余（含 pm-runtime-v2 的脏 RSC）全删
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

  // 0) App Router 的 RSC 负载：绝不拦截、绝不缓存，一律直通网络。
  //    判断依据：带 ?_rsc= 查询参数，或请求头 RSC: 1，或 Next-Router-Prefetch。
  //    这类响应是「某次构建」的产物，缓存它会直接导致发版后旧客户端卡死。
  if (
    url.searchParams.has("_rsc") ||
    request.headers.get("RSC") === "1" ||
    request.headers.get("Next-Router-Prefetch") === "1"
  ) {
    return; // 不调用 respondWith → 交给浏览器默认的网络请求
  }

  // 1) 导航请求：network-first（带超时），离线回退缓存的首页壳
  if (request.mode === "navigate") {
    event.respondWith(
      withTimeout(fetch(request), NET_TIMEOUT).catch(() =>
        caches.match("/").then((fallback) => fallback || Response.error())
      )
    );
    return;
  }

  // 2) API 请求：network-first + 成功即缓存；失败回退缓存并标记 X-SW-Fallback
  //    v4：不套 withTimeout —— 慢接口交给前端自己的 AbortController 管。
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
              return new Response(JSON.stringify({ error: "离线且无缓存数据", detail: "网络请求失败，且没有缓存数据（Service Worker 离线兜底）" }), {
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
      const network = withTimeout(fetch(request), NET_TIMEOUT)
        .then((response) => {
          // 只缓存正常的 200 basic 响应：别把 404/错误页也存进去
          if (response && response.ok && response.type === "basic") {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => cached);
      // 有缓存先秒回，同时后台刷新；没缓存就等网络结果
      return cached || network;
    })
  );
});
