"use client";

import { useEffect, useState } from "react";
import { useIndexData } from "@/hooks/useIndexData";
import { pageHidden } from "@/lib/page-visibility";
import { countdownText, marketPhase, nextPhase, PHASE_LABEL } from "@/lib/market";

const WEEKDAY = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/**
 * 头部第二层：行情带 + 时间轴。
 * 左：日期 / 当前阶段 / 距下一节点倒计时；中：指数跑马灯；右：后端服务状态。
 * 跑马灯渲染两遍实现无缝循环（CSS 动画位移 -50%）。
 */
export default function QuoteTape() {
  const { indices } = useIndexData();
  // 关键：now 初始为 null，挂载后才填真实时间。
  // 之前用 useState(() => new Date()) 会在服务端预渲染时把「构建/请求那一刻」的时钟
  // 焊进 SSR HTML，而客户端水合时是「现在」，两者文本必然不同 → React #418
  // （Text content does not match server-rendered HTML），整页水合失败、点击不再响应。
  const [now, setNow] = useState<Date | null>(null);
  // null = 还没问过；顶栏这盏灯只在挂载时和之后每 60 秒问一次，后台标签页不问
  const [health, setHealth] = useState<boolean | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const check = () => {
      fetch("/api/health")
        .then((r) => setHealth(r.ok))
        .catch(() => setHealth(false));
    };
    // 挂载时立刻问一次（哪怕标签页在后台，也要让这盏灯有结论），
    // 之后的轮询只在标签页可见时进行。
    check();
    const timer = setInterval(() => {
      if (!pageHidden()) check();
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  // now 为 null（SSR/首帧）时，时钟渲染成固定占位的「--:--:--」，
  // 服务端与客户端首帧完全一致，挂载后再由 effect 切到实时时间。
  const phase = now ? marketPhase(now) : "closed";
  const next = now ? nextPhase(now) : null;
  const clock = now
    ? [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":")
    : "--:--:--";
  const dateLine = now ? (
    <>
      {now.getMonth() + 1}月{now.getDate()}日 <i>{WEEKDAY[now.getDay()]}</i>
    </>
  ) : (
    <>—月—日 <i>—</i></>
  );
  const items = indices.map((idx) => {
    const pct = idx.changePercent;
    const isUp = pct !== null && pct > 0;
    const toneClass = pct === null || pct === 0 ? "flat" : isUp ? "up" : "down";
    return (
      <span key={idx.code}>
        <i>{idx.name}</i>
        <b>{idx.price === null ? "—" : idx.price.toFixed(2)}</b>
        <em className={toneClass}>
          {isUp ? "+" : ""}
          {pct === null ? "—" : `${pct.toFixed(2)}%`}
        </em>
      </span>
    );
  });

  return (
    <div className="tape">
      <div className="tape-meta">
        <span className="tape-clock">{clock}</span>
        <span className="tape-date">{dateLine}</span>
        <span className={`tape-phase ${phase === "trading" ? "on" : ""}`}>
          <i />
          {PHASE_LABEL[phase]}
        </span>
        <span
          className="tape-count"
          title={next ? `${next.label}：${next.at.toLocaleTimeString("zh-CN", { hour12: false })}` : "计算中"}
        >
          距{next ? next.label : "下一节点"} <b>{now && next ? countdownText(next.at.getTime() - now.getTime()) : "--:--:--"}</b>
        </span>
      </div>

      <div className="tape-view" aria-hidden="true">
        {items.length ? (
          <div className="tape-track">
            {items}
            {items}
          </div>
        ) : (
          <span className="tape-empty">A-SHARE · THS TERMINAL · 行情接入中</span>
        )}
      </div>

      <span
        className={`tape-health ${health === false ? "off" : ""}`}
        title={health === null ? "正在检测后端服务" : health ? "后端服务在线" : "后端服务未连接，数据可能是本地快照"}
      >
        <i />
        <span className="tape-health-txt">{health === null ? "检测中" : health ? "服务在线" : "服务未连接"}</span>
      </span>
    </div>
  );
}
