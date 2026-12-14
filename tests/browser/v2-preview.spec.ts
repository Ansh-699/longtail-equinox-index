import { expect, test, type BrowserContext } from "@playwright/test";
import fixture from "../../clients/equinox-v2/fixtures/v2.json" with { type: "json" };
import { ASK, BID, BOOK_PAGE_SIZE, PROGRAM_ID } from "../../clients/equinox-v2/src/constants.ts";
import { bookPagePda, marketPda, priceBoardPda } from "../../clients/equinox-v2/src/pda.ts";

// Signed-out /v2 coverage for npm run test:browser. No keys or live cluster needed.
test.use({ serviceWorkers: "block" });

const { samples, layouts } = fixture;
const markets = [
  { index: 1, symbol: "ANTHROPIC-PERP", ask: 100 },
  { index: 2, symbol: "SPACEX-PERP", ask: 200 },
];

function priceBoard() {
  const board = Buffer.from(samples.priceBoard.hex, "hex");
  const { fields, size } = layouts.PriceSlot;
  const start = layouts.PriceBoard.fields.slots;
  for (const { index, ask } of markets) {
    const offset = start + index * size;
    board.copy(board, offset, start, start + size);
    board.writeBigInt64LE(BigInt((ask - 0.5) * 10_000), offset + fields.price);
    board.writeBigInt64LE(BigInt(Math.floor(Date.now() / 1000)), offset + fields.publish_time);
  }
  return board;
}

// BookPageHeader + two Leaf records in the on-chain layout. 40 lots at
// the touch, then 60 lots half a dollar further away on either side.
function book(side: number, ask: number) {
  const page = Buffer.alloc(BOOK_PAGE_SIZE);
  page.write("EQ2BOOK_");
  page[8] = 1;
  page[10] = side;
  page.writeUInt32LE(samples.market.values.bookEpoch, 12);
  for (const [i, lots] of [40n, 60n].entries()) {
    const node = 64 + i * 88;
    const price = side === ASK ? ask + i * 0.5 : ask - 1 - i * 0.5;
    page[node] = 2; // NODE_LEAF
    page[node + 1] = side;
    page.writeBigUInt64LE(BigInt(i + 1), node + 16);
    page.writeBigUInt64LE(lots, node + 24);
    page.writeBigInt64LE(BigInt(price * 10_000), node + 80);
  }
  return page;
}

/** Canned replies for everything a page reads off this machine: the rollup accounts and the index history. Anything else is refused. */
async function serveFixtures(context: BrowserContext, baseURL: string | undefined) {
  const origin = new URL(baseURL!);
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(origin.hostname);
  const accounts = new Map<string, Buffer>();
  const boardKey = await priceBoardPda();
  for (const { index, ask } of markets) {
    const market = Buffer.from(samples.market.hex, "hex");
    market.writeUInt16LE(index, layouts.Market.fields.index);
    accounts.set(await marketPda(index), market);
    for (const side of [BID, ASK]) accounts.set(await bookPagePda(index, side, 0), book(side, ask));
  }

  const state = { unexpected: [] as string[], history: new Set<string>(), offline: false };
  await context.routeWebSocket((url) => url.host !== origin.host, (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "access-control-allow-origin": origin.origin };
    const selected = markets.find(({ symbol }) => url.pathname.endsWith(`/v1/index/${symbol}/history`));
    if (request.method() === "GET" && selected) {
      state.history.add(selected.symbol);
      const t = Math.floor(Date.now() / 1000) - 60;
      return route.fulfill({ headers, json: { points: [{ t, price: selected.ask - 0.5 }] } });
    }
    if (request.method() === "POST" && request.headers()["content-type"]?.includes("application/json")) {
      const rpc = request.postDataJSON();
      if (rpc.method === "getMultipleAccounts") {
        if (state.offline) return route.fulfill({ headers, status: 503, body: "Fixture offline" });
        accounts.set(boardKey, priceBoard());
        const value = rpc.params[0].map((key: string) => {
          const data = accounts.get(key);
          return data ? { data: [data.toString("base64"), "base64"], owner: fixture.programId, lamports: 1, executable: false } : null;
        });
        return route.fulfill({ headers, json: { jsonrpc: "2.0", id: rpc.id, result: { context: { slot: 1 }, value } } });
      }
      if (rpc.method) state.unexpected.push(rpc.method);
    }
    if (url.origin === origin.origin && request.method() === "GET") return route.continue();
    return route.abort();
  });
  return state;
}

for (const width of [1440, 375]) {
  test(`v2 previews depth, price limits and partial fills at ${width}px`, async ({ page, context, baseURL }) => {
    test.slow(); // The first /v2 visit compiles the route on the dev server.
    await page.setViewportSize({ width, height: 900 });
    const state = await serveFixtures(context, baseURL);

    await page.goto("/v2");
    const ticket = page.getByRole("region", { name: "Place order" });
    const size = ticket.getByLabel("Size", { exact: true });
    const stat = (name: string) => ticket.getByText(name, { exact: true }).locator("..").locator("dd");
    const slippage = ticket.getByRole("group", { name: "Maximum slippage" });
    await expect(page.getByTestId("index-price")).toHaveText("99.50", { timeout: 15_000 });
    await expect(ticket.getByRole("button", { name: "Sign in to trade" })).toBeVisible();
    await size.fill("1.25");
    await expect(ticket.getByText("Max buy $101.00")).toBeVisible();
    await expect(stat("Expected fill")).toHaveText("1.00 shares");
    await expect(stat("Average price")).toHaveText("$100.30");
    await expect(stat("Unfilled · cancels")).toHaveText("0.25 shares");

    await slippage.getByRole("button", { name: "0.1%" }).click();
    await expect(ticket.getByText("Max buy $100.10")).toBeVisible();
    await expect(stat("Expected fill")).toHaveText("0.40 shares");
    await expect(stat("Unfilled · cancels")).toHaveText("0.85 shares");
    await ticket.getByRole("button", { name: /^Sell/ }).click();
    await expect(ticket.getByText("Min sell $98.91")).toBeVisible();
    await expect(stat("Average price")).toHaveText("$99.00");

    await page.getByRole("button", { name: /^Bid 99\.00 dollars/ }).click();
    await expect(ticket.getByRole("tab", { name: "Limit" })).toHaveAttribute("aria-selected", "true");
    const limit = ticket.getByLabel("Limit price", { exact: true });
    await expect(limit).toHaveValue("99");
    await expect(stat("Unfilled · rests")).toHaveText("0.85 shares");
    await ticket.getByRole("tab", { name: "Post-only" }).click();
    await expect(ticket.getByRole("status")).toContainText("would cross the book");
    await limit.fill("99.01");
    await expect(ticket.getByRole("status")).toHaveCount(0);
    await size.fill("0.001");
    await expect(ticket.getByRole("status")).toContainText("Invalid size");

    await page.getByRole("button", { name: /Change market/ }).click();
    await page.getByRole("option", { name: /SpaceX/i }).click();
    await expect(page.getByTestId("index-price")).toHaveText("199.50");
    await expect(size).toHaveValue("");
    await expect(ticket.getByText("Max buy $200.20")).toBeVisible();
    await expect(slippage.getByRole("button", { name: "0.1%" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => [...state.history]).toEqual(markets.map(({ symbol }) => symbol));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await size.fill("1");
    await expect(stat("Expected fill")).toHaveText("0.40 shares");
    state.offline = true;
    await expect(ticket.getByRole("status")).toHaveText("Waiting for a fresh order book.");
    await expect(stat("Expected fill")).toHaveText("—");
    state.offline = false;
    await expect(stat("Expected fill")).toHaveText("0.40 shares");
    expect(state.unexpected).toEqual([]);
  });
}

// What a first visitor reads and can follow, on the same canned replies. Each check is a finding of
// the audit of 14 Dec 2026: the credit was scrolled out of view, three links opened v1 pages.
const REPO = "https://github.com/Ansh-699/longtail-equinox-index";
const DASHBOARD = "https://equinox.ansht.in/index";
/** Hosts and pages no link of the entry may open: the API host's older index page, the v1 repository, the v1 docs site, the mainnet launchpad. */
const V1_LINKS = 'a[href*="api.ansht.in"], a[href*="github.com/Ansh-699/Equinox"], a[href*="equinox-docs"], a[href*="/launch/mainnet"], a[href="/trade"]';

test("the terminal credits CoinGecko in view and links only the entry", async ({ page, context, baseURL }) => {
  test.slow();
  await serveFixtures(context, baseURL);
  for (const width of [390, 1280, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/v2");
    await expect(page.getByTestId("index-price")).toHaveText("99.50", { timeout: 15_000 });
    // In view as the page opens: no scrolling down, and none sideways inside a strip.
    const credit = page.getByRole("link", { name: "Data by CoinGecko API" });
    await expect(credit).toHaveAttribute("href", "https://www.coingecko.com/en/api");
    await expect(credit).toBeInViewport({ ratio: 1 });
    const box = (await credit.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // The funds are test tokens, said before sign-in at every width.
    await expect(page.getByText("settles in test USDC")).toBeInViewport();
    await expect(page.getByTestId("test-funds")).toBeVisible();
  }

  // At 1366 px the header shows every link.
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("link")).toHaveText(["Trade"]);
  await expect(page.getByRole("link", { name: "Docs" })).toHaveAttribute("href", `${REPO}#readme`);
  await expect(page.getByRole("link", { name: "Program on Solana Explorer" })).toHaveAttribute("href", `https://explorer.solana.com/address/${PROGRAM_ID}?cluster=devnet`);
  const index = page.getByRole("link", { name: "Equinox Index", exact: true });
  await expect(index).toHaveCount(2);
  for (const link of await index.all()) await expect(link).toHaveAttribute("href", `${DASHBOARD}?symbol=ANTHROPIC`);
  await expect(page.getByRole("link", { name: "How v2 works" })).toHaveAttribute("href", `${REPO}/blob/main/docs/v2/architecture.md`);
  await expect(page.locator(V1_LINKS)).toHaveCount(0);

  // A phone's menu lists no v1 account page either.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link")).toHaveText(["Trade", "Settings", "Docs ↗"]);
});

test("the home page credits CoinGecko on its first screen and links only the entry", async ({ page, context, baseURL }) => {
  test.slow();
  await serveFixtures(context, baseURL);
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Perpetual futures on tokenized assets");
    await expect(page.getByTestId("coingecko-credit")).toHaveText("Data by CoinGecko API");
    await expect(page.getByTestId("coingecko-credit")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
  await expect(page.getByRole("link", { name: "GitHub" }).first()).toHaveAttribute("href", REPO);
  await expect(page.getByRole("link", { name: "Docs" }).first()).toHaveAttribute("href", `${REPO}#readme`);
  await expect(page.getByRole("link", { name: "Equinox Index", exact: true })).toHaveAttribute("href", DASHBOARD);
  // The preview shows the v2 exchange only: no tab of invented launches.
  await expect(page.getByRole("tab")).toHaveText(["Trade", "Pre-IPO", "Portfolio"]);
  await expect(page.locator(V1_LINKS)).toHaveCount(0);
});

test("the v1 launchpad says it is retired and that its tokens are test tokens", async ({ page, context, baseURL }) => {
  test.slow();
  await serveFixtures(context, baseURL);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/launch");
  await expect(page.getByTestId("v1-retired")).toContainText("Equinox v1 is retired on devnet");
  await expect(page.getByTestId("launch-test-tokens")).toContainText("leftover test tokens on Solana devnet");
  await expect(page.getByTestId("launch-test-tokens")).toContainText("every $ figure on this page is test USDC");
  await expect(page.locator('a[href*="/launch/mainnet"]')).toHaveCount(0);
});
