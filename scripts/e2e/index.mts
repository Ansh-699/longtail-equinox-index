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

  // The page can fit the viewport while a nested table still clips its status
  // column. Check both tables, including the longer outlier and quorum messages.
  const checkTables = async () => {
    const tables = page.getByRole("table");
    assert(await tables.count() > 0);
    const clipped = await tables.evaluateAll((items) => items.flatMap((table) => {
      const frame = table.parentElement!.getBoundingClientRect();
      return [...table.querySelectorAll("tbody td")].filter((cell) => {
        const box = cell.getBoundingClientRect();
        return !box.width || box.left < frame.left - 1 || box.right > frame.right + 1 || cell.scrollWidth > cell.clientWidth + 1;
      }).map((cell) => cell.textContent);
    }));
    assert.deepEqual(clipped, [], "Issuer values must fit without horizontal scrolling");
  };
  for (const width of [1380, 911, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 910 });
    await page.goto(site);
    await page.getByText(/Offline demo/).waitFor();
    const chart = page.getByRole("slider", {name:"Inspect price history"});
    await chart.waitFor();
    const capture = async (name: string) => {
      if (!process.env.CAPTURE_DIR) return;
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})));
      });
      await page.screenshot({path: process.env.CAPTURE_DIR + "/" + name + ".png",fullPage:true});
    };
    const listed = page.getByRole("table", { name: "Listed stock tokens" });
    assert.equal(await listed.getByRole("columnheader").count(), 8);
    assert.equal(await listed.getByRole("rowheader").count(), 6);
    await checkTables();
    if (width === 1380) {
      await page.getByRole("button",{name:"Methodology"}).first().click();
      await page.getByRole("dialog",{name:"Inside the index"}).waitFor();
      await page.keyboard.press("Escape");
      if (await page.locator("#motion").isVisible()) {
        await page.emulateMedia({reducedMotion:"reduce"});
        await page.getByRole("button",{name:"Play orbit"}).waitFor();
        await page.emulateMedia({reducedMotion:"no-preference"});
        await page.getByRole("button",{name:"Pause orbit"}).waitFor();
      }
    }
    if (width === 1380) await capture("05-sample-index");
    if (width === 375) await capture("07-sample-mobile");
    await page.getByRole("button",{name:"1h",exact:true}).click();
    assert.equal(await chart.getAttribute("aria-valuemax"), "12");
    await chart.press("Home");
    assert.equal(await chart.getAttribute("aria-valuenow"),"0");
    await chart.press("ArrowUp");
    assert.equal(await chart.getAttribute("aria-valuenow"),"1");
    await chart.press("ArrowDown");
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
    if (width === 1380) await capture("06-sample-replay");
    const pnl = page.locator("#pnl");
    assert.match(await pnl.innerText(), /−\$450\.00/);
    await page.getByLabel("Notional").fill("0.001");
    assert.match(await pnl.innerText(), /Enter/);
    await page.getByLabel("Notional").fill("2500.20");
    await page.getByLabel("Direction").selectOption("1");
    assert.match(await pnl.innerText(), /\+\$1,125\.09/);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await checkTables();
    assert.equal(await listed.locator("tbody tr").count(), 6);
    assert.equal(await listed.locator("tr.unused").count(), 1);
    await page.getByRole("button", { name: "Clear" }).click();
    await rejected.waitFor({ state: "detached" });
    assert.equal(await listed.locator("tr.unused").count(), 0);
    assert(!new URL(page.url()).searchParams.has("inject"));
    const test = page.locator('[data-outage="spacex-xstocks"]');
    const expected = await test.locator("span").nth(2).innerText();
    await test.click();
    await page.locator('#outages button[aria-pressed="true"]').waitFor();
    assert.equal(await page.locator("#replay .result b").last().innerText(),expected);
    assert.equal(await page.getByLabel("Notional").inputValue(),"2500.20");
    assert.equal(await page.getByLabel("Direction").inputValue(),"1");
    await page.locator("#clear").click();
    await page.locator('#outages button[aria-pressed="true"]').waitFor({state:"detached"});
    for (const issuer of ["xStocks", "bStocks", "Ondo"]) {
      await page.getByRole("button",{name:"Exclude " + issuer, exact:true}).click();
      await page.getByRole("button",{name:"Restore " + issuer, exact:true}).waitFor();
    }
    // A shared replay URL can repeat an issuer. Count each exclusion once, like the API.
    const shared = new URL(page.url());
    shared.searchParams.append("omit", "spacex-xstocks");
    await page.goto(shared.href);
    await page.getByText(/Degraded · quorum/).waitFor();
    await page.getByText(/^3 excluded ·/).waitFor();
    await checkTables();
    assert.equal(await listed.locator("tr.unused").count(),3);
    await page.getByRole("button",{name:"Restore bStocks",exact:true}).click();
    await page.getByText("Quorum met").waitFor();
    assert.equal(await listed.locator("tr.unused").count(),2);
    await page.getByRole("button",{name:"Clear",exact:true}).click();
    await page.getByRole("button",{name:"Exclude xStocks",exact:true}).waitFor();
    assert.equal(await listed.locator("tr.unused").count(),0);
    for (const symbol of ["ANTHROPIC", "OPENAI", "TSLA", "SPACEX"]) {
      const tab = page.locator(`button[data-key="${symbol}"]`);
      await tab.focus();
      await tab.press("Enter");
      await page.locator(`button[data-key="${symbol}"][aria-pressed=true]`).waitFor();
      assert(await tab.evaluate(el => el === document.activeElement));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await checkTables();
    }
    console.log(`PASS offline replay and all four companies at ${width}px`);
  }
  // A slow GPU asset must never delay the quotes or reset a deep-linked market.
  const shader = Promise.withResolvers<void>();
  await page.route("**/orbit.js", async route => {
    await shader.promise;
    await route.continue();
  });
  try {
    await page.goto(site + "/sample/?symbol=OPENAI", {waitUntil:"commit"});
    await page.locator('#main[data-key="OPENAI"][data-quotes]').waitFor();
    assert.equal(await page.locator("#motion").isVisible(), false);
  } finally {
    shader.resolve();
  }
  await page.waitForLoadState("load");
  assert.equal(await page.locator("#headline h1").textContent(), "OpenAI");
  assert.deepEqual(errors, []);
} finally {
  server.close();
  await browser.close();
}
