import type { AlertRule } from "@/lib/watch-alerts";
import type { StockQuote } from "@/lib/stock-quote";
import { evaluateSignals as coreEvaluateSignals, movingAverage as coreMovingAverage } from "./alert-core.mjs";

// 纯计算在 alert-core.mjs，这里只补 TypeScript 类型，
// 让 Node 内置测试和 Next 构建共用同一份实现。

export interface AlertBar {
  day: string;
  close: number;
}

export interface AlertSignal {
  code: string;
  name: string;
  rule: "break_ma5" | "break_ma10" | "rise" | "fall";
  label: string;
  detail: string;
  severity: "warn" | "info";
  value: number | null;
  threshold: number;
}

export function movingAverage(closes: number[], window: number): number | null {
  return coreMovingAverage(closes, window) as number | null;
}

export function evaluateSignals(input: {
  quote: StockQuote;
  bars: AlertBar[];
  rule: AlertRule;
}): AlertSignal[] {
  return coreEvaluateSignals(input) as AlertSignal[];
}
