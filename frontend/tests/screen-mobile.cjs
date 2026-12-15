const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");

async function main() {
  const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const stock = { code: "600519", name: "股票名称兼容性测试", price: 1468.88, change_pct: 2.01, change_3d: -2.3, change_5d: 35.2, ma5_gap: 17.8, sealed: true, streak: 2, board_name: "食品饮料行业板块", board_gap_pct: 3.4, board_hold_days: 3, days_since_limit_up: 0, turnover_rate: 8.6, market_cap: 1800000000 };
    const group = { count: 1, items: [stock] };
    const initial = { trade_date: "2026-11-25", generated_at: "2026-11-25 15:35:00", picks: group, picks_week: group, picks_dual: group, picks_triple: group, board_ref: { count: 0, items: [] }, sources: [], error: "" };
    let result = initial;
    let status = { trade_date: initial.trade_date, generated_at: initial.generated_at, cached: true, stale: false };
    let fail = false;
    let reads = 0;
    const batches = Array.from({ length: 18 }, (_, index) => ({ trade_date: "2026-11-" + String(25 - index).padStart(2, "0"), generated_at: initial.generated_at, provider: "doubao", pool_size: 12, picks: [{ ...stock, reason: "测试理由", confidence: 4, passed_sets: ["三条件"] }], next_trade_date: "2026-11-26", validation: index ? { correct: 2, evaluated: 5, accuracy: 40, results: [] } : null }));
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      let body = { items: [], quotes: [], indices: [] };
      if (path === "/api/watchlist/status") body = status;
      if (path === "/api/watchlist") { reads += 1; body = fail ? { error: "测试扫描失败", trade_date: "" } : result; }
      if (path === "/api/watchlist/ai-picks") body = { latest: batches[0], batches, summary: { accuracy: 41.2, batches_evaluated: 17, picks_evaluated: 85, picks_correct: 35 } };
      if (path === "/api/session") body = { user: { username: "布局测试", role: "user" } };
      await route.fulfill({ json: body });
    });
    await page.goto((process.env.TEST_BASE_URL || "http://127.0.0.1:3210") + "/screen");
    await page.locator(".ai-history li").first().waitFor();
    for (const index of [1, 2, 3, 4]) await page.locator(".watch-group-head").nth(index).click();
    for (const width of [320, 390, 430, 540, 700, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const layout = await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".screen-pick-card")].filter((card) => card.getBoundingClientRect().width);
        const history = document.querySelector(".ai-history");
        return {
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
          cardOverflow: cards.some((card) => card.scrollWidth > card.clientWidth + 1),
          historyRows: new Set([...history.children].map((item) => item.getBoundingClientRect().top)).size,
          cards: cards.length,
        };
      });
      assert.equal(layout.overflow, false, "page overflow at " + width);
      assert.equal(layout.cardOverflow, false, "card overflow at " + width);
      assert.equal(layout.historyRows, 1);
      assert.equal(layout.cards, width <= 700 ? 4 : 0);
    }
    status = { ...status, trade_date: "2026-11-26", cached: false, stale: true };
    result = { ...initial, trade_date: "2026-11-26", generated_at: "2026-11-26 15:35:00" };
    const before = reads;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForFunction(() => document.querySelector(".screen-date")?.textContent.includes("2026-11-26"));
    assert.equal(reads, before + 1);
    fail = true;
    await page.getByRole("button", { name: "扫描全市场", exact: true }).click();
    await page.getByText("测试扫描失败", { exact: true }).waitFor();
    assert.match(await page.locator(".screen-date").innerText(), /2026-11-26/);
    assert.equal(await page.locator(".screen-pick-card").count(), 4);
    console.log("PASS: seven widths, four schemes, horizontal history, rollover update, failed-scan retention");
  } finally {
    await browser.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
