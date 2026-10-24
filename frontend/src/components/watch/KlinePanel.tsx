"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { fmtPct, fmtPrice, tone } from "@/lib/market";

// 个股日 K 线（自选股点开看走势）。
//
// 为什么手写 SVG 而不引图表库：
// 只需要「K 线 + 均线 + 成交量 + 十字光标」，用 recharts / echarts 会带进
// 几百 KB 依赖，而这几个形状用 <rect>/<path> 画出来不到 100 行。
//
// 配色：涨用 --up、跌用 --down，均线用青/紫/橙三条高饱色 ——
// 与「黑金单色」的旧观感区分开，同时保证红绿仍是涨跌的唯一主色，
// 均线颜色只做区分、不承载涨跌语义。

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
  bars: Bar[];
  ma5: (number | null)[];
  ma10: (number | null)[];
  ma20: (number | null)[];
  error: string | null;
}

const RANGES = [
  { key: 20, label: "20 日" },
  { key: 60, label: "60 日" },
  { key: 120, label: "120 日" },
] as const;

// 三条均线复用分区的语义色（青/紫/橙），跟随主题变量：
// 深色主题是高饱亮色，浅色主题自动换成深色版本，白底上同样分得清。
const MA_COLOR = {
  ma5: "var(--c-news)", // 青
  ma10: "var(--c-verdict)", // 紫
  ma20: "var(--c-market)", // 橙
} as const;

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

interface Props {
  code: string;
  name: string;
  onClose: () => void;
}

export default function KlinePanel({ code, name, onClose }: Props) {
  const [days, setDays] = useState<number>(60);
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

  // 加载态不单独存一个 boolean，而是从「已取到的结果属于哪次请求」推导出来。
  // 这样 effect 里不需要同步 setState（那是 React 19 lint 明确禁止的写法，
  // 也会多触发一轮渲染）；换股票/换周期时 loading 自动变 true，零延迟。
  const reqKey = `${code}:${days}`;
  const [result, setResult] = useState<{ key: string; data: KlineResponse } | null>(null);
  const loading = result?.key !== reqKey;
  const data = result?.key === reqKey ? result.data : null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let payload: KlineResponse;
      try {
        const res = await fetch(`/api/stocks/kline?code=${code}&days=${days}`, {
          cache: "no-store",
        });
        payload = (await res.json()) as KlineResponse;
      } catch (e) {
        payload = {
          code,
          symbol: code,
          bars: [],
          ma5: [],
          ma10: [],
          ma20: [],
          error: (e as Error).message || "日 K 取不到",
        };
      }
      if (!cancelled) setResult({ key: reqKey, data: payload });
    })();
    return () => {
      cancelled = true;
    };
  }, [code, days, reqKey]);

  // bars 用 useMemo 包一层：data?.bars ?? [] 每次渲染都会造一个新数组，
  // 直接塞进下面 useMemo 的依赖里会让它每帧重算。
  const bars = useMemo(() => data?.bars ?? [], [data]);
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const changePct =
    last && prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : null;

  // ---- 布局几何 ----
  const H = 260; // 主图高度
  const VH = 56; // 成交量高度
  const PAD_L = 8;
  const PAD_R = 52; // 右侧留给价格刻度
  const PAD_T = 10;
  const plotW = Math.max(80, width - PAD_L - PAD_R);

  const { min, max, step } = useMemo(() => {
    if (!bars.length) return { min: 0, max: 1, step: plotW };
    const lows = bars.map((b) => b.low);
    const highs = bars.map((b) => b.high);
    const lo = Math.min(...lows);
    const hi = Math.max(...highs);
    // 上下各留 6% 呼吸空间，最高最低不贴边
    const pad = (hi - lo) * 0.06 || hi * 0.02 || 1;
    const count = bars.length;
    return {
      min: lo - pad,
      max: hi + pad,
      step: plotW / count,
    };
  }, [bars, plotW]);

  const bodyW = Math.max(1.5, Math.min(11, step * 0.62));

  const yOf = (price: number) => {
    if (max === min) return PAD_T + H / 2;
    return PAD_T + ((max - price) / (max - min)) * H;
  };
  const xOf = (i: number) => PAD_L + step * (i + 0.5);

  const maxVol = bars.length ? Math.max(...bars.map((b) => b.volume)) : 1;

  /** 均线折线：跳过 null 段，避免从图左侧拉一条假线过来 */
  function maPath(series: (number | null)[]): string {
    const parts: string[] = [];
    let started = false;
    series.forEach((v, i) => {
      if (v === null || i >= bars.length) {
        started = false;
        return;
      }
      const x = xOf(i);
      const y = yOf(v);
      parts.push(`${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`);
      started = true;
    });
    return parts.join(" ");
  }

  const active = hover !== null ? bars[hover] : last;

  return (
    <section className="kline" aria-label={`${name} 日K线`}>
      <header className="kline-head">
        <div className="kline-title">
          <span className="kline-kicker">日 K · {code}</span>
          <h3>{name}</h3>
        </div>
        <div className="kline-quote">
          {active && (
            <>
              <span className={`kline-price num ${tone(changePct)}`}>{fmtPrice(active.close)}</span>
              <span className={`kline-pct num ${tone(changePct)}`}>{fmtPct(changePct)}</span>
            </>
          )}
        </div>
        <div className="kline-ranges" role="tablist" aria-label="K 线周期">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              role="tab"
              aria-selected={days === r.key}
              className={`kline-range ${days === r.key ? "active" : ""}`}
              onClick={() => setDays(r.key)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <button type="button" className="kline-close" onClick={onClose} aria-label="收起 K 线">
          <X />
        </button>
      </header>

      {loading && (
        <div className="kline-loading">
          <Loader2 className="mw-spin" />
          正在取日 K…
        </div>
      )}

      {!loading && data?.error && <div className="kline-err">{data.error}</div>}

      {!loading && !data?.error && bars.length > 0 && (
        <>
          <div className="kline-svg-wrap" ref={setWrap}>
            <svg
              width={width}
              height={H + VH + PAD_T + 16}
              role="img"
              aria-label={`${name} 近 ${bars.length} 个交易日 K 线`}
              onMouseLeave={() => setHover(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left - PAD_L;
                const i = Math.floor(x / step);
                setHover(i >= 0 && i < bars.length ? i : null);
              }}
            >
              {/* 横向网格 + 右侧价格刻度 */}
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const price = max - (max - min) * f;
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

              {/* K 线主体：影线 + 实体。涨用空心红、跌用实心绿是 A 股习惯，
                  但空心在深色底上不清晰，这里统一实体 + 边框，靠颜色区分。 */}
              {bars.map((b, i) => {
                const up = b.close >= b.open;
                const color = up ? "var(--up)" : "var(--down)";
                const x = xOf(i);
                const yHigh = yOf(b.high);
                const yLow = yOf(b.low);
                const yOpen = yOf(b.open);
                const yClose = yOf(b.close);
                const top = Math.min(yOpen, yClose);
                const hgt = Math.max(1, Math.abs(yClose - yOpen));
                return (
                  <g key={b.day} opacity={hover === null || hover === i ? 1 : 0.55}>
                    <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth="1" />
                    <rect
                      x={x - bodyW / 2}
                      y={top}
                      width={bodyW}
                      height={hgt}
                      fill={up ? color : color}
                      stroke={color}
                      strokeWidth="1"
                    />
                  </g>
                );
              })}

              {/* 均线 */}
              <path d={maPath(data?.ma5 ?? [])} fill="none" stroke={MA_COLOR.ma5} strokeWidth="1.4" />
              <path
                d={maPath(data?.ma10 ?? [])}
                fill="none"
                stroke={MA_COLOR.ma10}
                strokeWidth="1.4"
              />
              <path
                d={maPath(data?.ma20 ?? [])}
                fill="none"
                stroke={MA_COLOR.ma20}
                strokeWidth="1.4"
              />

              {/* 成交量 */}
              <g transform={`translate(0, ${PAD_T + H + 10})`}>
                {bars.map((b, i) => {
                  const up = b.close >= b.open;
                  const h = Math.max(1, (b.volume / maxVol) * VH);
                  return (
                    <rect
                      key={b.day}
                      x={xOf(i) - bodyW / 2}
                      y={VH - h}
                      width={bodyW}
                      height={h}
                      fill={up ? "var(--up)" : "var(--down)"}
                      opacity={hover === null || hover === i ? 0.55 : 0.28}
                    />
                  );
                })}
              </g>

              {/* 十字光标 */}
              {hover !== null && bars[hover] && (
                <line
                  x1={xOf(hover)}
                  y1={PAD_T}
                  x2={xOf(hover)}
                  y2={PAD_T + H + VH + 10}
                  stroke="var(--ink-faint)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}
            </svg>
          </div>

          <div className="kline-legend">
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
          </div>

          {active && (
            <dl className="kline-facts">
              <div>
                <dt>日期</dt>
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
          )}
        </>
      )}
    </section>
  );
}



