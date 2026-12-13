// Node 24 and Chrome. Reads the hosted feed and interrupts one poll in this tab.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const site = "https://equinox.ansht.in";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", req => {
    if (req.url().startsWith(site + "/sample/")) errors.push("Unexpected sample request");
  });
  await page.goto(site + "/index?symbol=TSLA");
  await page.getByRole("link", { name: "Try a replay" }).click();
  await page.locator("#replay").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("symbol"), "TSLA");
  await page.locator('button[data-key="SPACEX"]').click();
  await page.locator('#main[data-key="SPACEX"]').waitFor();
  await page.locator("#inject-id").selectOption("spacex-bstocks-tokenized-stock");
  // The live poll can supersede a click on slow connections. Compare one real response throughout this assertion.
  const replay = site + "/v1/index/SPACEX?inject=*";
  let snapshot: Promise<import("playwright").APIResponse> | undefined;
  await page.route(replay, async route => {
    snapshot ??= route.fetch();
    await route.fulfill({ response: await snapshot });
  });
  await page.getByRole("button", { name: "Inject" }).click();
  await page.getByRole("status").filter({ hasText: /bStocks.*outlier.*zero weight/ }).waitFor();
  assert(snapshot);
  const quote = await (await snapshot).json();
  assert.equal(await page.locator("[data-outage]").count(), quote.outages.length);
  assert(quote.outages.length > 0 && quote.baseline.price > 0);
  assert.match(await page.locator("#pnl").innerText(), /−\$450\.00/);
  const result = await page.locator("#pnl b").nth(1).innerText();
  assert.equal(Number(result.replace("−","-").replace(/[$,+]/g,"")), Number((1000*(1-quote.price/quote.baseline.price)).toFixed(2)) || 0);
  await page.locator("#notional").fill("2000");
  await page.locator("#outages button").first().click();
  await page.locator('#outages button[aria-pressed="true"]').waitFor();
  await page.unroute(replay);
  assert.equal(await page.locator("#notional").inputValue(),"2000");
  assert(!new URL(page.url()).searchParams.has("inject"));
  assert.equal(new URL(page.url()).searchParams.getAll("omit").length,1);
  await page.getByRole("button", { name: "Clear" }).click();
  await page.locator(".kicker").filter({ hasText: "Live index" }).waitFor();
  assert(!new URL(page.url()).searchParams.has("inject"));
  const path = site + "/v1/index";
  await page.route(path, route => route.abort());
  await page.getByRole("heading", { name: "Price unavailable" }).waitFor();
  assert.equal(await page.locator("#headline .price, #tabs button, #plot").count(), 0);
  await page.unroute(path);
  await page.getByRole("button", { name: "Retry" }).click();
  await page.getByText("Quorum met", { exact:true }).waitFor();
  assert.equal(await page.locator("#tabs button").count(), 4);
  assert.deepEqual(errors, []);
  console.log("PASS current company replay, outlier rejection, clear, interrupted poll and recovery");
} finally {
  await browser.close();
}
