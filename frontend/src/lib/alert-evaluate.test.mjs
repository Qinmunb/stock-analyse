import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSignals, movingAverage } from "./alert-core.mjs";

const RULE = {
  user_id: "test",
  code: "600000",
  break_ma5: true,
  break_ma10: true,
  rise_pct: 5,
  fall_pct: 5,
  updated_at: 0,
};

function quote(overrides = {}) {
  return {
    code: "600000",
    name: "浦发银行",
    price: 10,
    prev_close: 9.8,
    change: 0.2,
    change_pct: 2.04,
    high: 10.1,
    low: 9.7,
    turnover_rate: 1.2,
    amount: 1e8,
    market_cap: 1e10,
    time: "20261028150000",
    ok: true,
    ...overrides,
  };
}

function bars(closes) {
  return closes.map((close, index) => ({ day: `2026-10-${String(index + 1).padStart(2, "0")}`, close }));
}

test("movingAverage returns null until window is full", () => {
  assert.equal(movingAverage([1, 2, 3, 4], 5), null);
  assert.equal(movingAverage([1, 2, 3], 3), 2);
});

test("detects break of MA5 and MA10", () => {
  const signals = evaluateSignals({
    quote: quote({ price: 8, change_pct: -8 }),
    bars: bars([10, 10, 10, 10, 10, 10, 10, 10, 10, 10]),
    rule: RULE,
  });
  const labels = signals.map((signal) => signal.rule);
  assert.deepEqual(labels.sort(), ["break_ma10", "break_ma5", "fall"]);
});

test("does not trigger when price sits exactly on the average", () => {
  const signals = evaluateSignals({
    quote: quote({ price: 10, change_pct: 0 }),
    bars: bars([10, 10, 10, 10, 10]),
    rule: RULE,
  });
  assert.equal(signals.length, 0);
});

test("rise threshold is inclusive", () => {
  const signals = evaluateSignals({
    quote: quote({ price: 10, change_pct: 5 }),
    bars: [],
    rule: RULE,
  });
  assert.equal(signals.length, 1);
  assert.equal(signals[0].rule, "rise");
});

test("fall threshold is inclusive", () => {
  const signals = evaluateSignals({
    quote: quote({ price: 10, change_pct: -5 }),
    bars: [],
    rule: RULE,
  });
  assert.equal(signals.length, 1);
  assert.equal(signals[0].rule, "fall");
});

test("missing quote never produces signals", () => {
  const signals = evaluateSignals({
    quote: quote({ ok: false, price: null, change_pct: null }),
    bars: bars([10, 10, 10, 10, 10]),
    rule: RULE,
  });
  assert.equal(signals.length, 0);
});

test("disabled thresholds produce no signals", () => {
  const signals = evaluateSignals({
    quote: quote({ price: 10, change_pct: 9 }),
    bars: [],
    rule: { ...RULE, rise_pct: null, fall_pct: null },
  });
  assert.equal(signals.length, 0);
});
