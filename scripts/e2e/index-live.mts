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
  await page.getByRole("button", { name: "Inject" }).click();
  await page.getByRole("status").filter({ hasText: /bStocks.*outlier.*zero weight/ }).waitFor();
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
