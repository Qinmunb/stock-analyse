/**
 * 预警纯计算核心（无框架依赖）。
 *
 * 用 .mjs 是为了让 Node 内置测试器直接运行，不需要引入 Jest/Vitest，
 * 同时 TypeScript 侧可通过 .d.ts 获得类型。不要在此处发网络请求。
 */

export function movingAverage(closes, window) {
  if (closes.length < window) return null;
  const slice = closes.slice(-window);
  return slice.reduce((sum, value) => sum + value, 0) / window;
}

export function evaluateSignals({ quote, bars, rule }) {
  if (!quote || !quote.ok || quote.price === null || quote.price === undefined) return [];
  const closes = bars.map((bar) => bar.close).filter((v) => Number.isFinite(v));
  const name = quote.name || quote.code;
  const signals = [];
  const price = quote.price;

  const ma5 = movingAverage(closes, 5);
  const ma10 = movingAverage(closes, 10);

  if (rule.break_ma5 && ma5 !== null && price < ma5) {
    signals.push({
      code: quote.code,
      name,
      rule: "break_ma5",
      label: "跌破 5 日线",
      detail: `现价 ${price.toFixed(2)} < MA5 ${ma5.toFixed(2)}`,
      severity: "warn",
      value: price,
      threshold: Number(ma5.toFixed(2)),
    });
  }
  if (rule.break_ma10 && ma10 !== null && price < ma10) {
    signals.push({
      code: quote.code,
      name,
      rule: "break_ma10",
      label: "跌破 10 日线",
      detail: `现价 ${price.toFixed(2)} < MA10 ${ma10.toFixed(2)}`,
      severity: "warn",
      value: price,
      threshold: Number(ma10.toFixed(2)),
    });
  }

  const pct = quote.change_pct;
  if (rule.rise_pct !== null && pct !== null && pct !== undefined && pct >= rule.rise_pct) {
    signals.push({
      code: quote.code,
      name,
      rule: "rise",
      label: `涨幅达到 ${rule.rise_pct}%`,
      detail: `当日 ${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`,
      severity: "info",
      value: pct,
      threshold: rule.rise_pct,
    });
  }
  if (rule.fall_pct !== null && pct !== null && pct !== undefined && pct <= -rule.fall_pct) {
    signals.push({
      code: quote.code,
      name,
      rule: "fall",
      label: `跌幅达到 ${rule.fall_pct}%`,
      detail: `当日 ${pct.toFixed(2)}%`,
      severity: "warn",
      value: pct,
      threshold: -rule.fall_pct,
    });
  }

  return signals;
}

export function explainSignal(triggered) {
  if (!triggered.length) return "未触发";
  return triggered.map((signal) => signal.label).join(" · ");
}
