// Exercise the pricing UI without a wallet, API key, or hosted services.
// Run from the repository root with Node 24 and Chrome after npm ci.
import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { demoServer } from "../../services/index/src/demo.ts";

const browser = await chromium.launch({ channel: "chrome" });
const server = demoServer();
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === site) return route.continue();
    errors.push("Unexpected external request during offline replay");
    return route.abort();
  });

  for (const width of [1380, 375]) {
    await page.setViewportSize({ width, height: 910 });
    await page.goto(site);
    await page.getByText(/Offline demo/).waitFor();
    const chart = page.getByRole("slider", {name:"Inspect price history"});
    await chart.waitFor();
    const capture = async (name: string) => {
      if (process.env.CAPTURE_DIR) await page.screenshot({path: process.env.CAPTURE_DIR + "/" + name + ".png",fullPage:true});
    };
    await capture(width>1000 ? "05-sample-index" : "07-sample-mobile");
    await page.getByRole("button",{name:"1h",exact:true}).click();
    assert.equal(await chart.getAttribute("aria-valuemax"), "12");
    await chart.press("Home");
    assert.equal(await chart.getAttribute("aria-valuenow"),"0");
    await chart.press("ArrowRight");
    assert.equal(await chart.getAttribute("aria-valuenow"),"1");
    await page.getByRole("button",{name:"24h",exact:true}).click();
    await page.getByLabel("Issuer").selectOption("spacex-bstocks-tokenized-stock");
    await page.getByRole("button", { name: "Inject" }).click();
    const rejected = page.getByRole("status").filter({ hasText: /bStocks.*outlier.*zero weight/ });
    await rejected.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("inject"), "spacex-bstocks-tokenized-stock:1.45");
    await page.reload();
    await rejected.waitFor();
    if (width > 1000) await capture("06-sample-replay");
    const listed = page.locator("table").first();
    assert.equal(await listed.locator("tbody tr").count(), 6);
    assert.equal(await listed.locator("tr.unused").count(), 1);
    await page.getByRole("button", { name: "Clear" }).click();
    await rejected.waitFor({ state: "detached" });
    assert.equal(await listed.locator("tr.unused").count(), 0);
    assert(!new URL(page.url()).searchParams.has("inject"));
    for (const issuer of ["xStocks", "bStocks", "Ondo"]) {
      await page.getByRole("button",{name:"Exclude " + issuer, exact:true}).click();
      await page.getByRole("button",{name:"Restore " + issuer, exact:true}).waitFor();
    }
    await page.reload();
    await page.getByText(/Degraded · quorum/).waitFor();
    assert.equal(await listed.locator("tr.unused").count(),3);
    await page.getByRole("button",{name:"Restore bStocks",exact:true}).click();
    await page.getByText("Quorum met").waitFor();
    assert.equal(await listed.locator("tr.unused").count(),2);
    await page.getByRole("button",{name:"Clear",exact:true}).click();
    await page.getByRole("button",{name:"Exclude xStocks",exact:true}).waitFor();
    assert.equal(await listed.locator("tr.unused").count(),0);
    for (const symbol of ["ANTHROPIC", "OPENAI", "TSLA", "SPACEX"]) {
      const tab = page.locator(`button[data-key="${symbol}"]`);
      await tab.click();
      await page.locator(`button[data-key="${symbol}"][aria-pressed=true]`).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    console.log(`PASS offline replay and all four companies at ${width}px`);
  }
  assert.deepEqual(errors, []);
} finally {
  server.close();
  await browser.close();
}
