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
  const [now, setNow] = useState(() => new Date());
  // null = 还没问过；顶栏这盏灯只在挂载时和之后每 60 秒问一次，后台标签页不问
  const [health, setHealth] = useState<boolean | null>(null);

  useEffect(() => {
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

  const phase = marketPhase(now);
  const next = nextPhase(now);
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
        <span className="tape-clock">
          {[now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":")}
        </span>
        <span className="tape-date">
          {now.getMonth() + 1}月{now.getDate()}日 <i>{WEEKDAY[now.getDay()]}</i>
        </span>
        <span className={`tape-phase ${phase === "trading" ? "on" : ""}`}>
          <i />
          {PHASE_LABEL[phase]}
        </span>
        <span className="tape-count" title={`${next.label}：${next.at.toLocaleTimeString("zh-CN", { hour12: false })}`}>
          距{next.label} <b>{countdownText(next.at.getTime() - now.getTime())}</b>
        </span>
      </div>

      <div className="tape-view" aria-hidden="true">
        {items.length ? (
          <div className="tape-track">
            {items}
            {items}
          </div>
        ) : (
          <span className="tape-empty">A-SHARE · PRE-MARKET TERMINAL · 行情接入中</span>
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
