"use client";

import { useEffect, useRef } from "react";

/** 报头背景装饰 K 线（AURUM .masthead .chart-bg）。纯装饰，数据为定值走势。 */
export default function MastheadChart() {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const draw = () => {
      const box = canvas.parentElement?.getBoundingClientRect();
      if (!box) return;
      const dpr = window.devicePixelRatio || 1;
      const W = box.width;
      const H = box.height;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // 定值随机游走，保证服务端/客户端与多次渲染一致
      let s = 888;
      const rnd = () => {
        s = (s * 9301 + 49297) % 233280;
        return s / 233280;
      };

      const n = 90;
      const candles: { o: number; c: number; h: number; l: number }[] = [];
      let price = 100;
      for (let i = 0; i < n; i++) {
        const o = price;
        price += (rnd() - 0.42) * 3.4;
        const c = price;
        const h = Math.max(o, c) + rnd() * 1.8;
        const l = Math.min(o, c) - rnd() * 1.8;
        candles.push({ o, c, h, l });
      }

      const hi = Math.max(...candles.map((d) => d.h));
      const lo = Math.min(...candles.map((d) => d.l));
      const pad = 26;
      const y = (v: number) => pad + ((hi - v) / (hi - lo)) * (H - pad * 2);
      const step = W / n;
      const bw = Math.max(2, step * 0.56);

      // K 线：涨金、跌灰
      candles.forEach((d, i) => {
        const cx = i * step + step / 2;
        const up = d.c >= d.o;
        ctx.strokeStyle = up ? "rgba(201,169,98,.35)" : "rgba(140,140,150,.18)";
        ctx.fillStyle = up ? "rgba(201,169,98,.35)" : "rgba(140,140,150,.18)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, y(d.h));
        ctx.lineTo(cx, y(d.l));
        ctx.stroke();
        const top = y(Math.max(d.o, d.c));
        const hgt = Math.max(1, Math.abs(y(d.o) - y(d.c)));
        if (up) ctx.fillRect(cx - bw / 2, top, bw, hgt);
        else ctx.strokeRect(cx - bw / 2, top, bw, hgt);
      });

      // 累积均线
      ctx.strokeStyle = "rgba(232,207,154,.5)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      let sum = 0;
      candles.forEach((d, i) => {
        sum += d.c;
        const avg = sum / (i + 1);
        const cx = i * step + step / 2;
        if (i === 0) ctx.moveTo(cx, y(avg));
        else ctx.lineTo(cx, y(avg));
      });
      ctx.stroke();
    };

    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, []);

  return <canvas ref={ref} className="chart-bg" aria-hidden="true" />;
}
