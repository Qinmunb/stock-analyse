"use client";

import { useEffect } from "react";
import type { AlertResponse } from "@/types/watch-alerts";

/**
 * 全局预警通知器：挂在 MainLayout 上，任何页面开着都能收到系统通知。
 *
 * 之前预警只在用户打开 /alerts 或 /review 时才被评估，触发即错过；
 * 这里用独立轮询补上「页面开着但不在预警页」的场景。
 * 注意：不复用 hooks/ 下的轮询逻辑，那部分由另一条链路负责，避免耦合。
 */

/** 已通知过的触发 id 存这里，跨刷新去重 */
const STORAGE_KEY = "pm.alerts.fired";
const POLL_MS = 60_000;
/** localStorage 里最多保留多少条已通知记录，防止无限膨胀 */
const MAX_FIRED = 200;

function readFired(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr: unknown = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    // 存储损坏或被禁用时当作没通知过，最多多弹一次，不能因此崩掉轮询
    return [];
  }
}

function canNotify(): boolean {
  return typeof Notification !== "undefined" && Notification.permission === "granted";
}

export default function AlertNotifier() {
  useEffect(() => {
    let running = false;

    async function poll() {
      // 上一轮还没回来就跳过，避免请求堆积
      if (running) return;
      // 页面不可见时跳过：标签页在后台时通知意义不大，且省流量/省电
      if (document.hidden) return;
      running = true;
      try {
        const res = await fetch("/api/watchlist/alerts");
        if (!res.ok) return;
        const data = (await res.json()) as AlertResponse;

        const fired = readFired();
        const firedSet = new Set(fired);
        const fresh: string[] = [];
        const time = data.as_of ? new Date(data.as_of).toLocaleTimeString("zh-CN") : "";

        for (const item of data.triggers ?? []) {
          for (const sig of item.triggers ?? []) {
            // 去重键：股票 + 规则。同一股票同一条规则只通知一次，
            // 规则不再触发后 id 保留在记录里，重新触发也不会重复轰炸
            const id = `${item.code}:${sig.rule}`;
            if (firedSet.has(id)) continue;
            firedSet.add(id);
            fresh.push(id);

            if (canNotify()) {
              try {
                new Notification(`${item.name} · ${sig.label}`, {
                  body: `${sig.detail}（${time}）`,
                  tag: id,
                });
              } catch {
                // 个别环境（如部分安卓 WebView）不允许直接构造 Notification，静默降级
              }
            }
          }
        }

        // 无论是否真的弹了通知都记为已处理：否则用户后来才授权时，
        // 会一次性收到一大堆陈旧预警。未授权时的静默降级即「视为已通知」。
        if (fresh.length) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(fired.concat(fresh).slice(-MAX_FIRED)));
          } catch {
            // 存储写满/被禁用时忽略，代价只是下次可能重复通知
          }
        }
      } catch {
        // 网络或服务端错误静默忽略，下一轮再试
      } finally {
        running = false;
      }
    }

    // 挂载后立刻评估一次，否则用户最长要等一个轮询周期才能收到第一条通知
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => clearInterval(timer);
  }, []);

  return null;
}
