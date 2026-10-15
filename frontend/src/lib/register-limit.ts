// 注册限流（内存滑动窗口，按 IP）。
//
// 为什么必须限流：这是公网站点，注册接口完全开放。只要不设闸门，
// 就会被脚本批量刷出成千上万个账号 —— 这些账号虽然没内容，但：
//  - 每个新账号都会打一次豆包 API（预热、首次请求），直接烧站长的钱；
//  - 撑爆 users 表和会话表；
//  - 满屏假账号，之后想找真实用户都费劲。
//
// 为什么放内存而不是 Redis/SQLite：
// 内存滑动窗口对本场景足够，且重启即清空 —— 对「防批量注册」这个目标
// 来说，重启清空反而是好事，重启成本远低于让脚本有时间绕开额度。
//
// 只统计「成功」的注册，不统计尝试：输错密码、名字重名这类被业务规则
// 挡掉的请求根本没建号，不该消耗配额。之前统计所有尝试，导致同一 IP
// 下正常用户输错两次就把额度用光 —— 那是设计缺陷，不是防刷需要。
//
// 注意：Cloudflare 隧道会把真实客户端 IP 放在 CF-Connecting-IP，取不到就退到
// x-forwarded-for，避免所有请求看起来都来自同一个 IP（那样限流会误伤所有人）。

const WINDOW_MS = 60 * 60 * 1000; // 1 小时
const MAX_PER_IP = 20;            // 每 IP 每小时最多成功注册 20 个

const buckets = new Map<string, number[]>();

export function clientIp(request: Request): string {
  const h = request.headers;
  const resolved =
    h.get("cf-connecting-ip") ||
    (h.get("x-forwarded-for") || "").split(",")[0].trim() ||
    h.get("x-real-ip") ||
    "unknown";

  // 取不到真实 IP 时代限流会退化成「全站共用一个桶」，必须让人看得见，
  // 而不是安静地让全站共用 20 个名额。
  if (resolved === "unknown") {
    console.warn("[register-limit] 拿不到客户端 IP，限流已退化为全局桶");
  }
  return resolved;
}

/** 该 IP 在窗口内是否已经用满配额 */
export function registerBlocked(ip: string): boolean {
  const cut = Date.now() - WINDOW_MS;
  return (buckets.get(ip) || []).filter((t) => t > cut).length >= MAX_PER_IP;
}

/** 注册成功后记一笔。只在真正建号之后调用。 */
export function noteRegister(ip: string): void {
  const now = Date.now();
  const cut = now - WINDOW_MS;
  const hit = (buckets.get(ip) || []).filter((t) => t > cut);
  hit.push(now);
  buckets.set(ip, hit);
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