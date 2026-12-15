"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { fmtPct, fmtPrice, tone } from "@/lib/market";

// 个股走势（点自选行展开）。与手机端 mobile/src/chart.tsx 同一套形态：
//   分时 / 日 K / 周 K / 月 K / 五日 + 成交量副图 + 均价线 + 五档盘口。
//
// 为什么手写 SVG 而不引图表库：
// 只需要「折线 + K 线 + 均线 + 成交量 + 十字光标」，用 recharts / echarts 会带进
// 几百 KB 依赖，而这几个形状用 <rect>/<path> 画出来不到 200 行。
//
// 配色：涨用 --up、跌用 --down；均线用青/紫/橙三条高饱色 ——
// 保证红绿仍是涨跌的唯一主色，均线颜色只做区分、不承载涨跌语义。
// 分时均价线用金色（同花顺口径），与三条均线区分开。

type Kind = "minute" | "d" | "w" | "m" | "five";

interface Bar {
  day: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface KlineResponse {
  code: string;
  symbol: string;
  scale: number;
  bars: Bar[];
  ma5: (number | null)[];
  ma10: (number | null)[];
  ma20: (number | null)[];
  error: string | null;
}

interface MinutePoint {
  t: string;
  price: number;
  avg: number | null;
  vol: number;
}

interface MinuteResponse {
  code: string;
  points: MinutePoint[];
  prevClose: number | null;
  error: string | null;
}

interface FiveSession {
  date: string;
  label: string;
  points: { t: string; price: number; vol: number }[];
}

interface FiveResponse {
  code: string;
  days: FiveSession[];
  error: string | null;
}

interface QuoteLevel {
  price: number | null;
  vol: number | null;
}

interface QuoteResponse {
  quotes: {
    code: string;
    price: number | null;
    prev_close: number | null;
    open: number | null;
    high: number | null;
    low: number | null;
    change: number | null;
    change_pct: number | null;
    amplitude: number | null;
    turnover_rate: number | null;
    vol_ratio: number | null;
    amount: number | null;
    limit_up: number | null;
    limit_down: number | null;
    avg_price: number | null;
    bids: QuoteLevel[];
    asks: QuoteLevel[];
    time: string | null;
    ok: boolean;
  }[];
  error: string | null;
}

const KINDS: { key: Kind; label: string; scale?: 240 | 1200 | 7200 }[] = [
  { key: "minute", label: "分时" },
  { key: "d", label: "日 K", scale: 240 },
  { key: "w", label: "周 K", scale: 1200 },
  { key: "m", label: "月 K", scale: 7200 },
  { key: "five", label: "五日" },
];

// 三条均线复用分区的语义色（青/紫/橙），跟随主题变量：
// 深色主题是高饱亮色，浅色主题自动换成深色版本，白底上同样分得清。
const MA_COLOR = {
  ma5: "var(--c-news)", // 青
  ma10: "var(--c-verdict)", // 紫
  ma20: "var(--c-market)", // 橙
} as const;

/** 分时均价线：同花顺用金色，与三条均线的青紫橙区分开 */
const AVG_COLOR = "#e9a93c";

/**
 * 分时横轴 = 交易分钟，不是数据行号。
 *
 * 新浪 `CN_MinlineService.getMinlineData` 给的是
 *   09:25（集合竞价）+ 09:30..11:29 + 13:00..15:30
 * 共 264 行，且**没有 11:30 / 15:00 这两行本身**。
 * 若按行号等分，11:30 会落在 45.6% 而不是正中，刻度就和折线对不上。
 * 所以先按分钟把时刻折算成 0..240 的槽位，午休一整段被压掉。
 */
const AM_OPEN = 9 * 60 + 30;
const AM_CLOSE = 11 * 60 + 30;
const PM_OPEN = 13 * 60;
const PM_CLOSE = 15 * 60;
const SESSION_MIN = AM_CLOSE - AM_OPEN + (PM_CLOSE - PM_OPEN); // 240

function minuteSlot(t: string): number {
  const m = /^(\d{1,2}):(\d{1,2})/.exec(t);
  if (!m) return 0;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  if (mins <= AM_CLOSE) return Math.max(mins - AM_OPEN, 0);
  if (mins < PM_OPEN) return AM_CLOSE - AM_OPEN;
  return Math.min(AM_CLOSE - AM_OPEN + (mins - PM_OPEN), SESSION_MIN);
}

/**
 * 成交量格式化。
 *
 * 新浪 K 线返回的 volume 单位是「股」，不是「元」。
 * 之前误用了 fmtAmount（那是给成交额用的，按元换算成亿/万亿），
 * 5,545,531 股会显示成「0亿」—— 数字没错，单位错了。
 */
function fmtVolume(shares: number): string {
  if (!Number.isFinite(shares) || shares <= 0) return "—";
  if (shares >= 1e8) return `${(shares / 1e8).toFixed(2)} 亿股`;
  if (shares >= 1e4) return `${(shares / 1e4).toFixed(2)} 万股`;
  return `${Math.round(shares)} 股`;
}

/** 手数格式化（五档挂单量用） */
function fmtLots(lots: number | null): string {
  if (lots === null || !Number.isFinite(lots)) return "—";
  if (lots >= 1e4) return `${(lots / 1e4).toFixed(1)}万`;
  return String(Math.round(lots));
}

interface Props {
  code: string;
  name: string;
  onClose: () => void;
}

export default function KlinePanel({ code, name, onClose }: Props) {
  const [kind, setKind] = useState<Kind>("minute");
  const [hover, setHover] = useState<number | null>(null);
  // 用 callback ref 而不是 useRef + useEffect([])：
  // .kline-svg-wrap 只在数据到位后才渲染，组件挂载那一刻它还不存在。
  // 老写法里 effect 拿到 null 就再也不重试了，宽度永远停在默认值 720,
  // 在 390px 的手机上表现为「右侧价格刻度被裁掉」。
  const [width, setWidth] = useState(0);
  const roRef = useRef<ResizeObserver | null>(null);
  const setWrap = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(Math.round(w));
    });
    ro.observe(el);
    roRef.current = ro;
    const w = el.getBoundingClientRect().width;
    if (w > 0) setWidth(Math.round(w));
  }, []);
  useEffect(() => () => roRef.current?.disconnect(), []);

  // 加载态不单独存 boolean，而是从「已取到的结果属于哪次请求」推导：
  // 换股票/换周期时 loading 自动变 true，零延迟，也不需要在 effect 里同步 setState。
  const reqKey = `${code}:${kind}`;
  const [result, setResult] = useState<{
    key: string;
    bars: Bar[];
    ma5: (number | null)[];
    ma10: (number | null)[];
    ma20: (number | null)[];
    minute: MinutePoint[];
    five: FiveSession[];
    error: string | null;
  } | null>(null);
  // 五档与快照走另一条请求：切周期不重取，节省一次往返
  const [quote, setQuote] = useState<QuoteResponse["quotes"][number] | null>(null);

  const loading = result?.key !== reqKey;
  const data = result?.key === reqKey ? result : null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const empty = {
        bars: [] as Bar[],
        ma5: [] as (number | null)[],
        ma10: [] as (number | null)[],
        ma20: [] as (number | null)[],
        minute: [] as MinutePoint[],
        five: [] as FiveSession[],
      };
      try {
        const scale = KINDS.find((k) => k.key === kind)?.scale;
        if (scale) {
          const res = await fetch(`/api/stocks/kline?code=${code}&scale=${scale}&days=120`, {
            cache: "no-store",
          });
          const p = (await res.json()) as KlineResponse;
          if (!cancelled)
            setResult({
              key: reqKey,
              ...empty,
              bars: p.bars ?? [],
              ma5: p.ma5 ?? [],
              ma10: p.ma10 ?? [],
              ma20: p.ma20 ?? [],
              error: p.error ?? null,
            });
          return;
        }
        const path =
          kind === "five"
            ? `/api/stocks/minute?code=${code}&kind=five`
            : `/api/stocks/minute?code=${code}&kind=minute`;
        const res = await fetch(path, { cache: "no-store" });
        if (kind === "five") {
          const p = (await res.json()) as FiveResponse;
          if (!cancelled)
            setResult({ key: reqKey, ...empty, five: p.days ?? [], error: p.error ?? null });
        } else {
          const p = (await res.json()) as MinuteResponse;
          if (!cancelled)
            setResult({ key: reqKey, ...empty, minute: p.points ?? [], error: p.error ?? null });
        }
      } catch (e) {
        if (!cancelled)
          setResult({ key: reqKey, ...empty, error: (e as Error).message || "走势取不到" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, kind, reqKey]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/stock/quotes?codes=${code}`, { cache: "no-store" });
        const p = (await res.json()) as QuoteResponse;
        if (!cancelled) setQuote(p.quotes?.[0] ?? null);
      } catch {
        // 快照失败不影响走势：五档区显示空，价格区退到 K 线最后一根
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  // ---- 数据整理 ----
  const bars = useMemo(() => data?.bars ?? [], [data]);
  const minute = useMemo(() => data?.minute ?? [], [data]);
  const five = useMemo(() => data?.five ?? [], [data]);

  // 分时：把五日拉平成一条以「交易日序号 + 分钟」为 x 的序列
  const minuteSeries = useMemo(() => {
    if (kind === "five") {
      const pts: { t: string; price: number; vol: number; seg: number }[] = [];
      five.forEach((d, si) => {
        d.points.forEach((p) => pts.push({ ...p, seg: si }));
      });
      return pts;
    }
    return minute.map((p) => ({ t: p.t, price: p.price, vol: p.vol, seg: 0 }));
  }, [kind, minute, five]);

  const avgSeries = useMemo(() => {
    if (kind !== "minute") return [] as (number | null)[];
    return minute.map((p) => p.avg);
  }, [kind, minute]);

  const prevClose = quote?.prev_close ?? null;
  const lastBar = bars[bars.length - 1];
  const active = hover !== null ? bars[hover] : lastBar;

  // ---- 布局几何 ----
  const H = 260; // 主图高度
  const VH = 56; // 成交量高度
  const PAD_L = 8;
  const PAD_R = 62; // 右侧留给价格刻度（52 时 `1457.14` 七位数字正好贴到裁切边缘，末位被切）
  const PAD_T = 10;
  const plotW = Math.max(80, width - PAD_L - PAD_R);

  const isMinuteLike = kind === "minute" || kind === "five";

  /** 分时的 y 域：以昨收为中心上下对称（同花顺口径），涨跌幅刻度才对称 */
  const minuteRange = useMemo(() => {
    const prices = minuteSeries.map((p) => p.price);
    const avgs = avgSeries.filter((v): v is number => v !== null);
    const all = [...prices, ...avgs];
    if (prevClose !== null) all.push(prevClose);
    if (!all.length) return { min: 0, max: 1 };
    const hi = Math.max(...all);
    const lo = Math.min(...all);
    const span = Math.max(hi - (prevClose ?? (hi + lo) / 2), (prevClose ?? (hi + lo) / 2) - lo);
    const base = prevClose ?? (hi + lo) / 2;
    const pad = span * 1.12 || base * 0.01 || 1;
    return { min: base - pad, max: base + pad };
  }, [minuteSeries, avgSeries, prevClose]);

  const kRange = useMemo(() => {
    if (!bars.length) return { min: 0, max: 1 };
    const lo = Math.min(...bars.map((b) => b.low));
    const hi = Math.max(...bars.map((b) => b.high));
    // 上下各留 6% 呼吸空间，最高最低不贴边
    const pad = (hi - lo) * 0.06 || hi * 0.02 || 1;
    return { min: lo - pad, max: hi + pad };
  }, [bars]);

  const range = isMinuteLike ? minuteRange : kRange;
  const count = isMinuteLike ? minuteSeries.length : bars.length;
  const step = count > 0 ? plotW / count : plotW;
  const bodyW = Math.max(1.5, Math.min(11, step * 0.62));

  const yOf = (price: number) => {
    if (range.max === range.min) return PAD_T + H / 2;
    return PAD_T + ((range.max - price) / (range.max - range.min)) * H;
  };
  const xOf = (i: number) => PAD_L + step * (i + 0.5);

  /**
   * 横轴归一化位置（0..1）。
   * A 股分时图的横轴是「交易分钟」不是「数据行号」：
   *  09:30-11:30 = 0..120，13:00-15:00 = 120..240，午休一整段被压掉。
   * 新浪 `CN_MinlineService.getMinlineData` 给 09:25（集合竞价）+ 09:30..11:29
   * + 13:00..15:30，共 264 行，且没有 11:30 / 15:00 这两行本身。
   * 若按行号等分，11:30 会落在 45.6% 而不是正中，刻度就和折线对不上。
   */
  const fxOf = (i: number): number => {
    if (!isMinuteLike) return count > 0 ? (i + 0.5) / count : 0;
    const p = minuteSeries[i];
    if (!p) return 0;
    const span = kind === "five" ? Math.max(five.length, 1) : 1;
    return (p.seg * SESSION_MIN + minuteSlot(p.t)) / (span * SESSION_MIN);
  };
  /** 分时 x：分钟槽位 → 像素（K 线仍走 xOf 的等分） */
  const mx = (i: number): number => (isMinuteLike ? PAD_L + fxOf(i) * plotW : xOf(i));
  /** 第 i 根量柱的像素宽度（按分钟间距，不按行数） */
  const barWOf = (i: number): number => {
    if (!isMinuteLike) return bodyW;
    const a = fxOf(i);
    const b = i + 1 < count ? fxOf(i + 1) : Math.min(a + 1 / SESSION_MIN, 1);
    return Math.max(1, (b - a) * plotW * 0.75);
  };

  const maxVol = isMinuteLike
    ? Math.max(1, ...minuteSeries.map((p) => p.vol))
    : Math.max(1, ...bars.map((b) => b.volume));

  /** 均线折线：跳过 null 段，避免从图左侧拉一条假线过来 */
  function maPath(series: (number | null)[]): string {
    const parts: string[] = [];
    let started = false;
    series.forEach((v, i) => {
      if (v === null || i >= bars.length) {
        started = false;
        return;
      }
      parts.push(`${started ? "L" : "M"}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`);
      started = true;
    });
    return parts.join(" ");
  }

  /** 分时折线（含五日）：遇到新的交易日段要断开，不能跨日连线 */
  function pricePath(): string {
    const parts: string[] = [];
    let started = false;
    let seg = -1;
    minuteSeries.forEach((p, i) => {
      if (p.seg !== seg) {
        seg = p.seg;
        started = false;
      }
      parts.push(`${started ? "L" : "M"}${mx(i).toFixed(1)},${yOf(p.price).toFixed(1)}`);
      started = true;
    });
    return parts.join(" ");
  }

  function avgPath(): string {
    const parts: string[] = [];
    let started = false;
    avgSeries.forEach((v, i) => {
      if (v === null) {
        started = false;
        return;
      }
      parts.push(`${started ? "L" : "M"}${mx(i).toFixed(1)},${yOf(v).toFixed(1)}`);
      started = true;
    });
    return parts.join(" ");
  }

  // ---- 头部展示值 ----
  const headPrice = isMinuteLike
    ? minuteSeries.length
      ? minuteSeries[minuteSeries.length - 1].price
      : quote?.price ?? null
    : (active?.close ?? null);
  const headPct = isMinuteLike
    ? prevClose && headPrice !== null
      ? ((headPrice - prevClose) / prevClose) * 100
      : quote?.change_pct ?? null
    : bars.length >= 2 && headPrice !== null
      ? ((headPrice - bars[bars.length - 2].close) / bars[bars.length - 2].close) * 100
      : null;

  const label = KINDS.find((k) => k.key === kind)?.label ?? "分时";

  return (
    <section className="kline" aria-label={`${name} ${label}走势`}>
      <header className="kline-head">
        <div className="kline-title">
          <span className="kline-kicker">
            {label} · {code}
          </span>
          <h3>{name}</h3>
        </div>
        <div className="kline-quote">
          {headPrice !== null && (
            <>
              <span className={`kline-price num ${tone(headPct)}`}>{fmtPrice(headPrice)}</span>
              <span className={`kline-pct num ${tone(headPct)}`}>{fmtPct(headPct)}</span>
            </>
          )}
        </div>
        <div className="kline-ranges" role="tablist" aria-label="走势周期">

          {KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              role="tab"
              aria-selected={kind === k.key}
              className={`kline-range ${kind === k.key ? "active" : ""}`}
              onClick={() => {
                setKind(k.key);
                setHover(null);
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
        <button type="button" className="kline-close" onClick={onClose} aria-label="收起走势">
          <X />
        </button>
      </header>

      {loading && (
        <div className="kline-loading">
          <Loader2 className="mw-spin" />
          正在取{label}…
        </div>
      )}

      {!loading && data?.error && <div className="kline-err">{data.error}</div>}

      {!loading && !data?.error && count > 0 && (
        <>
          <div className="kline-body">
            <div className="kline-svg-wrap" ref={setWrap}>
              <svg
                width={width || 720}
                height={H + VH + PAD_T + 16}
                role="img"
                aria-label={`${name} ${label}走势`}
                onMouseLeave={() => setHover(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = e.clientX - rect.left - PAD_L;
                  if (!isMinuteLike) {
                    const i = Math.floor(x / step);
                    setHover(i >= 0 && i < count ? i : null);
                    return;
                  }
                  // 分时：把鼠标 x 反解成交易分钟，再找最近的一行
                  const target = (x / plotW) * SESSION_MIN;
                  let best = -1;
                  let bestD = Infinity;
                  minuteSeries.forEach((p, i) => {
                    const d = Math.abs(p.seg * SESSION_MIN + minuteSlot(p.t) - target);
                    if (d < bestD) {
                      bestD = d;
                      best = i;
                    }
                  });
                  setHover(best >= 0 ? best : null);
                }}
              >
                {/* 横向网格 + 右侧价格刻度 */}
                {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                  const price = range.max - (range.max - range.min) * f;
                  const y = PAD_T + H * f;
                  return (
                    <g key={f}>
                      <line
                        x1={PAD_L}
                        y1={y}
                        x2={PAD_L + plotW}
                        y2={y}
                        stroke="var(--line-soft)"
                        strokeWidth="1"
                      />
                      <text
                        x={PAD_L + plotW + 6}
                        y={y + 4}
                        fill="var(--ink-faint)"
                        fontSize="11"
                        fontFamily="var(--mono)"
                      >
                        {fmtPrice(price)}
                      </text>
                    </g>
                  );
                })}

                {/* 分时的昨收中线（虚线）+ 右侧百分比刻度 */}
                {isMinuteLike && prevClose !== null && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={yOf(prevClose)}
                      x2={PAD_L + plotW}
                      y2={yOf(prevClose)}
                      stroke="var(--ink-faint)"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                    {[0, 0.5, 1].map((f) => {
                      const price = range.max - (range.max - range.min) * f;
                      const pct = ((price - prevClose) / prevClose) * 100;
                      return (
                        <text
                          key={`pct-${f}`}
                          x={PAD_L + plotW + 6}
                          y={PAD_T + H * f + 14}
                          fill={tone(pct) === "up" ? "var(--up)" : tone(pct) === "down" ? "var(--down)" : "var(--ink-faint)"}
                          fontSize="10"
                          fontFamily="var(--mono)"
                        >
                          {`${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`}
                        </text>
                      );
                    })}
                  </>
                )}

                {isMinuteLike ? (
                  <>
                    {/* 分时线 + 均价线。五日模式下按交易日分段，段间断开 */}
                    <path
                      d={pricePath()}
                      fill="none"
                      stroke="var(--ink)"
                      strokeWidth="1.2"
                      opacity="0.85"
                    />
                    {kind === "minute" && avgPath() && (
                      <path d={avgPath()} fill="none" stroke={AVG_COLOR} strokeWidth="1.2" />
                    )}
                    {/* 五日分段的竖直分隔线 + 日期 */}
                    {kind === "five" &&
                      five.map((d, si) => {
                        const segStart = five.slice(0, si).reduce((n, x) => n + x.points.length, 0);
                        if (si === 0) return null;
                        const x = mx(segStart);
                        return (
                          <line
                            key={`seg-${d.date}`}
                            x1={x}
                            y1={PAD_T}
                            x2={x}
                            y2={PAD_T + H + VH + 10}
                            stroke="var(--line-soft)"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                        );
                      })}
                  </>
                ) : (
                  <>
                    {/* K 线主体：影线 + 实体。涨用红、跌用绿是 A 股习惯 */}
                    {bars.map((b, i) => {
                      const up = b.close >= b.open;
                      const color = up ? "var(--up)" : "var(--down)";
                      const x = xOf(i);
                      const yOpen = yOf(b.open);
                      const yClose = yOf(b.close);
                      const top = Math.min(yOpen, yClose);
                      const hgt = Math.max(1, Math.abs(yClose - yOpen));
                      return (
                        <g key={`${b.day}-${i}`} opacity={hover === null || hover === i ? 1 : 0.55}>
                          <line x1={x} y1={yOf(b.high)} x2={x} y2={yOf(b.low)} stroke={color} strokeWidth="1" />
                          <rect
                            x={x - bodyW / 2}
                            y={top}
                            width={bodyW}
                            height={hgt}
                            fill={color}
                            stroke={color}
                            strokeWidth="1"
                          />
                        </g>
                      );
                    })}

                    {/* 均线 */}
                    <path d={maPath(data?.ma5 ?? [])} fill="none" stroke={MA_COLOR.ma5} strokeWidth="1.4" />
                    <path d={maPath(data?.ma10 ?? [])} fill="none" stroke={MA_COLOR.ma10} strokeWidth="1.4" />
                    <path d={maPath(data?.ma20 ?? [])} fill="none" stroke={MA_COLOR.ma20} strokeWidth="1.4" />
                  </>
                )}

                {/* 成交量 */}
                <g transform={`translate(0, ${PAD_T + H + 10})`}>
                  {isMinuteLike
                    ? minuteSeries.map((p, i) => {
                        const h = Math.max(1, (p.vol / maxVol) * VH);
                        const prev = i > 0 && minuteSeries[i - 1].seg === p.seg ? minuteSeries[i - 1].price : p.price;
                        const w = barWOf(i);
                        return (
                          <rect
                            key={`v-${i}`}
                            x={mx(i) - w / 2}
                            y={VH - h}
                            width={w}
                            height={h}
                            fill={p.price >= prev ? "var(--up)" : "var(--down)"}
                            opacity={hover === null || hover === i ? 0.55 : 0.28}
                          />
                        );
                      })
                    : bars.map((b, i) => {
                        const h = Math.max(1, (b.volume / maxVol) * VH);
                        return (
                          <rect
                            key={`v-${b.day}-${i}`}
                            x={xOf(i) - bodyW / 2}
                            y={VH - h}
                            width={bodyW}
                            height={h}
                            fill={b.close >= b.open ? "var(--up)" : "var(--down)"}
                            opacity={hover === null || hover === i ? 0.55 : 0.28}
                          />
                        );
                      })}
                </g>

                {/* 十字光标 */}
                {hover !== null && (
                  <line
                    x1={mx(hover)}
                    y1={PAD_T}
                    x2={mx(hover)}
                    y2={PAD_T + H + VH + 10}
                    stroke="var(--ink-faint)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                )}

                {/* 午休分界：11:30 / 13:00 之间不可交易，画一条竖线断开视觉连续 */}
                {isMinuteLike && kind === "minute" && (
                  <line
                    x1={PAD_L + plotW / 2}
                    y1={PAD_T}
                    x2={PAD_L + plotW / 2}
                    y2={PAD_T + H + VH + 10}
                    stroke="var(--line-soft)"
                    strokeWidth="1"
                  />
                )}

                {/* 轴标签 */}
                {kind === "five"
                  ? five.map((d, si) => {
                      const segStart = five.slice(0, si).reduce((n, x) => n + x.points.length, 0);
                      const x = Math.min(
                        Math.max(mx(segStart) + 4, PAD_L),
                        PAD_L + plotW - 34,
                      );
                      return (
                        <text
                          key={`fd-${d.date}`}
                          x={x}
                          y={PAD_T + H + VH + 24}
                          fill="var(--ink-faint)"
                          fontSize="11"
                          fontFamily="var(--mono)"
                        >
                          {d.label}
                        </text>
                      );
                    })
                  : isMinuteLike
                    ? ["09:30", "11:30", "15:00"].map((t, i) => (
                        <text
                          key={t}
                          x={PAD_L + (plotW * i) / 2 - (i === 0 ? 0 : i === 1 ? 16 : 30)}
                          y={PAD_T + H + VH + 24}
                          fill="var(--ink-faint)"
                          fontSize="11"
                          fontFamily="var(--mono)"
                        >
                          {t}
                        </text>
                      ))
                    : [0, Math.floor(bars.length / 2), bars.length - 1].map((i) => (
                        <text
                          key={`d-${i}`}
                          x={Math.min(Math.max(PAD_L + step * (i + 0.5) - 22, PAD_L), PAD_L + plotW - 44)}
                          y={PAD_T + H + VH + 24}
                          fill="var(--ink-faint)"
                          fontSize="11"
                          fontFamily="var(--mono)"
                        >
                          {bars[i]?.day.slice(5) ?? ""}
                        </text>
                      ))}
              </svg>
            </div>

            {/* 五档盘口：只在分时/五日挂，与同花顺一致 */}
            {isMinuteLike && quote && (quote.asks.length > 0 || quote.bids.length > 0) && (
              <aside className="kline-levels" aria-label="五档盘口">
                {(quote.asks ?? [])
                  .slice()
                  .reverse()
                  .map((lv, i) => (
                    <LevelRow key={`a-${i}`} label={`卖${5 - i}`} level={lv} price={quote.price} side="ask" />
                  ))}
                {(quote.bids ?? []).map((lv, i) => (
                  <LevelRow key={`b-${i}`} label={`买${i + 1}`} level={lv} price={quote.price} side="bid" />
                ))}
                <p className="kline-levels-src">
                  {quote.limit_up !== null && quote.limit_down !== null
                    ? `涨停 ${fmtPrice(quote.limit_up)} / 跌停 ${fmtPrice(quote.limit_down)}`
                    : "五档快照"}
                </p>
              </aside>
            )}
          </div>

          <div className="kline-legend">
            {isMinuteLike ? (
              <>
                {kind === "minute" && (
                  <span>
                    <i style={{ background: AVG_COLOR }} />
                    均价 {quote?.avg_price == null ? "—" : fmtPrice(quote.avg_price)}
                  </span>
                )}
                <span>
                  <i style={{ background: "var(--ink-dim)" }} />
                  最新 {fmtPrice(headPrice)}
                </span>
                <span>
                  <i style={{ background: "var(--up)" }} />
                  涨跌 {fmtPct(headPct)}
                </span>
              </>
            ) : (
              <>
                <span>
                  <i style={{ background: MA_COLOR.ma5 }} />
                  MA5
                </span>
                <span>
                  <i style={{ background: MA_COLOR.ma10 }} />
                  MA10
                </span>
                <span>
                  <i style={{ background: MA_COLOR.ma20 }} />
                  MA20
                </span>
              </>
            )}
          </div>

          {/* 底部事实栏：K 线显示 OHLC + 量，分时显示时间/价/量/振幅 */}
          {isMinuteLike ? (
            <dl className="kline-facts">
              <div>
                <dt>时间</dt>
                <dd className="num">
                  {hover !== null && minuteSeries[hover]
                    ? minuteSeries[hover].t
                    : minuteSeries.length
                      ? minuteSeries[minuteSeries.length - 1].t
                      : "—"}
                </dd>
              </div>
              <div>
                <dt>价格</dt>
                <dd className={`num ${tone(headPct)}`}>{fmtPrice(headPrice)}</dd>
              </div>
              <div>
                <dt>均价</dt>
                <dd className="num">{quote?.avg_price == null ? "—" : fmtPrice(quote.avg_price)}</dd>
              </div>
              <div>
                <dt>开盘</dt>
                <dd className="num">{fmtPrice(quote?.open ?? null)}</dd>
              </div>
              <div>
                <dt>振幅</dt>
                <dd className="num">{quote?.amplitude == null ? "—" : `${quote.amplitude.toFixed(2)}%`}</dd>
              </div>
              <div>
                <dt>量比</dt>
                <dd className="num">{quote?.vol_ratio == null ? "—" : quote.vol_ratio.toFixed(2)}</dd>
              </div>
            </dl>
          ) : (
            active && (
              <dl className="kline-facts">
                <div>
                  <dt>{kind === "d" ? "日期" : kind === "w" ? "周" : "月"}</dt>
                  <dd className="num">{active.day}</dd>
                </div>
                <div>
                  <dt>开</dt>
                  <dd className="num">{fmtPrice(active.open)}</dd>
                </div>
                <div>
                  <dt>高</dt>
                  <dd className="num up">{fmtPrice(active.high)}</dd>
                </div>
                <div>
                  <dt>低</dt>
                  <dd className="num down">{fmtPrice(active.low)}</dd>
                </div>
                <div>
                  <dt>收</dt>
                  <dd className="num">{fmtPrice(active.close)}</dd>
                </div>
                <div>
                  <dt>量</dt>
                  <dd className="num">{fmtVolume(active.volume)}</dd>
                </div>
              </dl>
            )
          )}
        </>
      )}
    </section>
  );
}

function LevelRow({
  label,
  level,
  price,
  side,
}: {
  label: string;
  level: QuoteLevel;
  price: number | null;
  side: "ask" | "bid";
}) {
  // 价格相对现价染色：挂高价偏红、挂低价偏绿（同花顺也是这个直觉）
  const cls =
    level.price === null || price === null
      ? ""
      : level.price > price
        ? "up"
        : level.price < price
          ? "down"
          : "";
  return (
    <div className="kline-level">
      <span className="kline-level-name">{label}</span>
      <span className={`kline-level-price num ${cls}`}>
        {level.price === null ? "—" : fmtPrice(level.price)}
      </span>
      <span className="kline-level-vol num">{side === "ask" ? fmtLots(level.vol) : fmtLots(level.vol)}</span>
    </div>
  );
}
