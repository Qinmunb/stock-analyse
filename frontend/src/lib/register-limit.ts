// 注册限流（内存滑动窗口，按 IP）。
//
// 为什么必须限流：这是公网站点，注册接口完全开放。只要不设闸门，
// 就会被脚本批量刷出成千上万个账号 —— 这些账号虽然没内容，但：
//  - 每个新账号都会打一次豆包 API（预热、首次请求），直接烧站长的钱；
//  - 撑爆 users 表和会话表；
//  - 满屏假账号，之后想找真实用户都费劲。
//
// 为什么放内存而不是 Redis/SQLite：
// 内存滑动窗口对本场景足够（几十人规模），且重启即清空 —— 对「防批量注册」
// 这个目标来说，重启清空反而是好事，重启成本远低于让脚本有时间绕��额。
//
// 注意：Cloudflare 隧道会把真实客户端 IP 放在 CF-Connecting-IP，取不到就退到
// x-forwarded-for，避免所有请求看起来都来自同一个 IP（那样限流会误伤所有人）。

const WINDOW_MS = 60 * 60 * 1000; // 1 小时
const MAX_PER_IP = 5;            // 每 IP 每小时最多注册 5 个

type Hit = number[];
const buckets = new Map<string, number[]>();

export function clientIp(request: Request): string {
  const h = request.headers;
  return (
    h.get("cf-connecting-ip") ||
    (h.get("x-forwarded-for") || "").split(",")[0].trim() ||
    h.get("x-real-ip") ||
    "unknown"
  );
}

export function rateLimited(ip: string): boolean {
  const now = Date.now();
  const cut = now - WINDOW_MS;
  const hit = (buckets.get(ip) || []).filter((t) => t > cut);
  if (hit.length >= MAX_PER_IP) {
    buckets.set(ip, hit);
    return true;
  }
  hit.push(now);
  buckets.set(ip, hit);
  return false;
}

/** 定期清掉过期桶，防止 Map 无限增长（被扫 IP 时这是唯一的泄漏点） */
const timer = setInterval(() => {
  const cut = Date.now() - WINDOW_MS;
  for (const [k, v] of buckets) {
    const kept = v.filter((t) => t > cut);
    if (kept.length === 0) buckets.delete(k);
    else buckets.set(k, kept);
  }
}, 5 * 60 * 1000);
if (typeof timer.unref === "function") timer.unref();