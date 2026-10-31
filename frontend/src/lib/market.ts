// 盘中市场相关的前端工具：交易时段判断、轮询节奏、数值格式化
//
// 交易时段按 A 股规则：连续竞价 09:30–11:30 与 13:00–15:00，
// 09:15–09:30 为集合竞价，其余为休市。这里不判断法定节假日，
// 而是用「行情数据时间是否为当天」来识别休市，避免误报实时。

export type MarketPhase = "pre_open" | "trading" | "lunch" | "closed" | "weekend";

export const PHASE_LABEL: Record<MarketPhase, string> = {
  pre_open: "集合竞价",
  trading: "交易中",
  lunch: "午间休市",
  closed: "已收盘",
  weekend: "周末休市",
};

function minutesOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

/* 交易节点（分钟）。与 marketPhase 的判断口径一致，改一处要改两处。 */
const T_AUCTION = 9 * 60 + 15;
const T_OPEN = 9 * 60 + 30;
const T_LUNCH = 11 * 60 + 30;
const T_AFTERNOON = 13 * 60;
const T_CLOSE = 15 * 60;

/** 判断当前处于哪个交易阶段（不含节假日判断）。 */
export function marketPhase(now: Date = new Date()): MarketPhase {
  const day = now.getDay();
  if (day === 0 || day === 6) return "weekend";
  const m = minutesOfDay(now);
  if (m >= 9 * 60 + 15 && m < 9 * 60 + 30) return "pre_open";
  if (m >= 9 * 60 + 30 && m <= 11 * 60 + 30) return "trading";
  if (m > 11 * 60 + 30 && m < 13 * 60) return "lunch";
  if (m >= 13 * 60 && m <= 15 * 60) return "trading";
  return "closed";
}

/**
 * 下一个交易节点：headerStrip 上的倒计时用它。
 * label 是「在等什么」的人话（集合竞价 / 开盘 / 午间休市 / 午后开盘 / 收盘 /
 * 下一交易日），at 是那一刻的时间点。不判断节假日，与 marketPhase 同口径。
 */
export function nextPhase(now: Date = new Date()): { label: string; at: Date } {
  const atMinute = (minute: number, dayOffset = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
    return d;
  };
  const day = now.getDay();
  if (day !== 0 && day !== 6) {
    const m = minutesOfDay(now);
    if (m < T_AUCTION) return { label: "集合竞价", at: atMinute(T_AUCTION) };
    if (m < T_OPEN) return { label: "开盘", at: atMinute(T_OPEN) };
    if (m <= T_LUNCH) return { label: "午间休市", at: atMinute(T_LUNCH) };
    if (m < T_AFTERNOON) return { label: "午后开盘", at: atMinute(T_AFTERNOON) };
    if (m <= T_CLOSE) return { label: "收盘", at: atMinute(T_CLOSE) };
  }
  // 收盘后 / 周末：滚到下一个工作日的集合竞价（节假日仍会被误判成次日，
  // 与 marketPhase 一样靠「行情时间是否为当天」兜底，不在这里猜假期）
  let offset = 1;
  let wd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getDay();
  while (wd === 0 || wd === 6) {
    offset += 1;
    wd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getDay();
  }
  return { label: "下一交易日", at: atMinute(T_AUCTION, offset) };
}

/** 倒计时文本：一天内 HH:MM:SS，超过一天带天数（周末会是「2天 09:12:00」这种）。 */
export function countdownText(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = Math.floor(total / 86400);
  const h = pad(Math.floor((total % 86400) / 3600));
  const m = pad(Math.floor((total % 3600) / 60));
  const s = pad(total % 60);
  return day > 0 ? `${day}天 ${h}:${m}:${s}` : `${h}:${m}:${s}`;
}

/**
 * 根据交易阶段给出建议的轮询间隔（毫秒）。
 * 0 表示不自动轮询，只保留手动刷新。
 */export function pollIntervalFor(phase: MarketPhase): number {
  switch (phase) {
    case "trading":
      return 15000;   // 交易中：15 秒
    case "pre_open":
      return 30000;   // 集合竞价：30 秒
    case "lunch":
      return 60000;   // 午休：1 分钟
    default:
      return 0;       // 收盘/周末：不自动轮询
  }
}

/** 行情时间是否不是「今天」——用于识别休市或数据源停更。 */
export function isStaleTradingData(asOf: string | undefined, now: Date = new Date()): boolean {
  if (!asOf) return false;
  const day = asOf.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
  return day !== today;
}

// ------------------------------------------------------------
// 格式化
// ------------------------------------------------------------

export function fmtPrice(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toFixed(digits);
}

export function fmtPct(value: number | null | undefined, digits = 2, withSign = true): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const sign = withSign && value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
}

/** 元 -> 亿/万亿，用于成交额。 */
export function fmtAmount(yuan: number | null | undefined): string {
  if (yuan === null || yuan === undefined || Number.isNaN(yuan) || yuan === 0) return "—";
  const yi = yuan / 1e8;
  if (Math.abs(yi) >= 1e4) return `${(yi / 1e4).toFixed(2)}万亿`;
  return `${yi.toFixed(0)}亿`;
}

/** 元 -> 带符号的亿元，用于主力净流入。 */
export function fmtInflow(yuan: number | null | undefined, digits = 2): string {
  if (yuan === null || yuan === undefined || Number.isNaN(yuan)) return "—";
  const yi = yuan / 1e8;
  const sign = yi > 0 ? "+" : "";
  return `${sign}${yi.toFixed(digits)}亿`;
}

/** 涨跌语义的样式类；不依赖颜色单独表意（同时会带 +/- 符号与箭头）。 */
export function tone(value: number | null | undefined): "up" | "down" | "flat" {
  if (value === null || value === undefined || Number.isNaN(value) || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

/** "2026-09-11 16:14:54" -> "16:14:54" */
export function timeOnly(stamp: string | null | undefined): string {
  if (!stamp) return "—";
  const m = stamp.match(/(\d{2}:\d{2}:\d{2})/);
  return m ? m[1] : stamp;
}

/** "2026-09-11 16:14:54" -> "09-11 16:14" */
export function shortStamp(stamp: string | null | undefined): string {
  if (!stamp) return "—";
  const m = stamp.match(/^\d{4}-(\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]}` : stamp;
}

/** 涨跌家数条：返回上涨占比（0-100），用于宽度条渲染。 */
export function upRatioOf(up: number | null | undefined, down: number | null | undefined): number {
  const u = up ?? 0;
  const d = down ?? 0;
  if (u + d === 0) return 50;
  return (u / (u + d)) * 100;
}
