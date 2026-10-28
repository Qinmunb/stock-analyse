import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDailyReview, buildMorningBrief } from "./trading-desk-core.mjs";

const trade = {
  code: "600000",
  name: "浦发银行",
  change_pct: 3.2,
  triggers: [{ rule: "rise", label: "涨幅达到 5%" }],
  kline_available: true,
};

test("brief keeps missing market data as — instead of 0", () => {
  const brief = buildMorningBrief({ overview: null, analysis: null, news: null, watchCount: 0 });
  assert.equal(brief.metrics[0].value, "—");
  assert.equal(brief.metrics[0].detail, "—");
  assert.equal(brief.stance, "无法判断");
});

test("brief reports data gap explicitly", () => {
  const brief = buildMorningBrief({
    overview: {
      as_of: "2026-10-28 09:20:00",
      indices: [{ code: "sh000001", name: "上证指数", price: null, change_pct: null }],
      breadth: null,
      emotion: null,
      top_industry_boards: [],
      degraded: true,
      missing_fields: ["上证指数.price"],
      error: "",
    },
    analysis: null,
    news: null,
    watchCount: 0,
  });
  assert.equal(brief.metrics[0].value, "—");
  assert.equal(brief.sections[1].empty, "板块数据暂不可用。");
});

test("review counts up/down/alert and gives tomorrow notes", () => {
  const review = buildDailyReview({
    overview: { as_of: "2026-10-28", degraded: true, error: "" },
    rows: [
      trade,
      { code: "600001", name: "示例", change_pct: -1.1, triggers: [], kline_available: true },
    ],
  });
  assert.equal(review.stats[0].value, "1");
  assert.equal(review.stats[1].value, "1");
  assert.equal(review.stats[2].value, "1");
  assert.ok(review.tomorrow.some((line) => line.includes("降级")));
});

test("review marks unavailable quote as not decidable", () => {
  const review = buildDailyReview({
    overview: null,
    rows: [{ code: "600001", name: "示例", change_pct: null, triggers: [], kline_available: false }],
  });
  assert.equal(review.rows[0].note, "行情未取得，复盘不可判定");
});
