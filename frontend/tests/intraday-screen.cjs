const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");

async function main() {
  const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const empty = { count: 0, items: [] };
    const stock = { code: "000001", name: "盘中测试股", price: 16.5, change_pct: 10, change_3d: 25, change_5d: 40, days_since_limit_up: 0, sealed: true, merged_hits: ["二条件"], merged_hit_count: 1 };
    let clock = 0;
    let reads = 0;
    let fail = false;
    let mode = "intraday";
    let payload = { screen_rule_version: "severe-next-session-v2", trade_date: "2026-11-27", generated_at: "2026-11-27 10:00:10", screen_mode: "intraday", provisional: true, quote_time_start: "20261127100000", quote_time_end: "20261127100002", live_coverage: { received: 5000, requested: 5100, candidates: 100, calculated: 99 }, picks: empty, picks_merged: { count: 1, items: [stock] }, picks_stable_a: empty, picks_stable_b: empty, picks_anomaly: empty, board_ref: empty, sources: [], error: "" };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      let result = { items: [], quotes: [], indices: [] };
      if (url.pathname === "/api/watchlist/status") result = { cached: false, trade_date: "2026-11-27", generated_at: "", stale: false, screen_mode: mode };
      if (url.pathname === "/api/watchlist") {
        reads += 1;
        assert.equal(url.searchParams.get("mode"), "auto");
        if (url.searchParams.get("refresh") === "true") {
          clock += 1;
          payload = { ...payload, generated_at: "2026-11-27 10:01:" + String(clock).padStart(2, "0"), quote_time_end: "20261127100100", picks_merged: empty };
        }
        result = fail ? { error: "实时行情覆盖不足", trade_date: "" } : { ...payload, screen_mode: mode, provisional: mode === "intraday" };
      }
      if (url.pathname === "/api/watchlist/ai-picks") result = { latest: null, batches: [], summary: null };
      if (url.pathname === "/api/session") result = { user: { username: "测试", role: "user" } };
      await route.fulfill({ json: result });
    });
    await page.goto((process.env.TEST_BASE_URL || "http://127.0.0.1:3210") + "/screen");
    await page.waitForFunction(() => document.querySelector(".screen-date")?.textContent.includes("盘中"));
    assert.equal(reads, 1);
    assert.match(await page.locator(".screen-freshness").innerText(), /20261127100000/);
    const aiHeader = page.locator(".watch-group-head").filter({ hasText: "AI 精选" });
    if (await aiHeader.getAttribute("aria-expanded") !== "true") await aiHeader.click();
    assert.equal(await page.getByRole("button", { name: "让 AI 从条件池选 5 只", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "扫描全市场", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".screen-freshness")?.textContent.includes("20261127100100"));
    assert.equal(reads, 2);
    assert.equal(await page.locator(".screen-pick-card").count(), 0);
    fail = true;
    await page.getByRole("button", { name: "扫描全市场", exact: true }).click();
    await page.getByText("实时行情覆盖不足", { exact: true }).waitFor();
    assert.match(await page.locator(".screen-date").innerText(), /2026-11-27/);
    fail = false;
    mode = "close";
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForFunction(() => document.querySelector(".screen-date")?.textContent.includes("收盘条件"));
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    }
    console.log("PASS: intraday first load, forced rescreen, failed quote retention, closed AI isolation, session transition, four widths");
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
