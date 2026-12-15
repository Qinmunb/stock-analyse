const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");

async function main() {
  const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const empty = { count: 0, items: [] };
    const stock = { code: "600519", name: "严重异动预测示例", price: 20, change_pct: 8, change_3d: 20, change_5d: 40, days_since_limit_up: 0, anomaly_need: 3.15, anomaly_trigger_price: 20.63, anomaly_forecast: true, anomaly_triggered: false, anomaly_rule: "10日内累计偏离+100%", anomaly_benchmark: "sh000002", anomaly_dev10: 96.8 };
    const payload = { trade_date: "2026-11-25", generated_at: "2026-11-25 16:00:00", picks: empty, picks_merged: empty, picks_stable_a: empty, picks_stable_b: empty, picks_anomaly: { count: 1, items: [stock] }, board_ref: empty, sources: [], funnel: { universe: 5000, limit_up: 100, pullback: 20, board_hold: 0, merged_union: 1, anomaly_excluded: 1, anomaly_forecast: 1 }, error: "" };
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const result = path === "/api/watchlist" ? payload : path === "/api/watchlist/status" ? { cached: true, trade_date: payload.trade_date, generated_at: payload.generated_at } : path === "/api/watchlist/ai-picks" ? { latest: null, batches: [], summary: null } : path === "/api/session" ? { user: { username: "测试", role: "user" } } : { items: [], indices: [], quotes: [] };
      await route.fulfill({ json: result });
    });
    await page.goto((process.env.TEST_BASE_URL || "http://127.0.0.1:3210") + "/screen");
    await page.locator(".watch-group-head").filter({ hasText: "已剔除" }).click();
    for (const width of [320, 390, 540, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const body = page.locator("#anomaly-body");
      const text = await body.innerText();
      assert.match(text, /3.150%/);
      assert.match(text, /20.63/);
      assert.match(text, /普通异动/);
      assert.match(text, /0%/);
      assert.doesNotMatch(text, /近2日偏离已超|3日异动.*次/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    }
    console.log("PASS: severe-only explanation, trigger price and rise, benchmark assumption, five widths");
  } finally {
    await browser.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
