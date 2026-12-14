import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { handler, poll, refreshBoard, type State } from "../src/server.ts";

const companies = JSON.parse(readFileSync(new URL("../baskets.json", import.meta.url), "utf8"));
const sample = JSON.parse(readFileSync(new URL("./fixtures/simple-price.json", import.meta.url), "utf8"));
const now = Math.floor(Date.now() / 1000);
// The fixture, re-stamped as fresh.
const fresh = Object.fromEntries(Object.entries(sample).map(([id, q]) => [id, { ...(q as object), last_updated_at: now - 20 }]));

async function serve(state: State) {
  const server = createServer(handler(state, { corsOrigins: ["https://equinox.ansht.workers.dev"], dashboard: "<html>dash</html>" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}
const v2 = JSON.parse(readFileSync(new URL("../v2.json", import.meta.url), "utf8"));
// The board as the keeper leaves it: SpaceX in slot 2, posted three seconds ago.
const slot = (price: number, publishedAt: number) => ({ price, confidence: 0.14, publishedAt, sequence: 7, mode: 0 });
const empty = slot(0, 0);
const state = (): State => ({ companies, quotes: fresh, fetchedAt: now, lastError: null, v2, board: { slots: [empty, empty, slot(150.01, now - 3), empty], readAt: now }, history: {}, historySize: 3, pollS: 60 });

test("GET /v1/index/:symbol returns the index, its spread, age and issuers, with attribution", async () => {
  const { base, close } = await serve(state());
  try {
    for (const symbol of ["SPACEX", "spacex-perp"]) {
      const body = await (await fetch(`${base}/v1/index/${symbol}`)).json();
      assert.equal(body.symbol, "SPACEX-PERP");
      assert.ok(body.price > 149 && body.price < 151);
      for (const field of ["confidence", "confidencePct", "sources", "spread", "asOf", "ageS"]) assert.equal(typeof body[field], "number", field);
      assert.deepEqual([body.confidenceBasis, body.sources, body.tradable, body.pauseReason], ["max deviation", 6, true, null]);
      assert.equal(body.degraded, false);
      assert.equal(body.baskets.listed.issuers.length, 6);
      assert.ok(body.baskets.listed.issuers.every((i: { ageS: number }) => i.ageS >= 20 && i.ageS <= 25));
      assert.ok(!("onchain" in body));
      const { ageS, diffPct, ...board } = body.board;
      assert.deepEqual(board, {
        price: 150.01, confidence: 0.14, publishedAt: now - 3, stale: false, sequence: 7, mode: "active", account: v2.board,
        explorer: `https://explorer.solana.com/address/${v2.board}?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app`,
      });
      assert.ok(ageS >= 3 && ageS <= 8, `${ageS}`);
      assert.ok(Math.abs(diffPct) < 1);
      assert.equal(body.attribution.text, "Powered by CoinGecko");
      assert.equal(body.attribution.credit, "Data by CoinGecko API");
    }
    assert.equal((await fetch(`${base}/v1/index/NOPE`)).status, 404);
    // Every row of the summary carries the same confidence fields; a market with no price on the board has none.
    const { companies: rows } = await (await fetch(`${base}/v1/index`)).json();
    const row = (key: string) => rows.find((r: { key: string }) => r.key === key);
    assert.deepEqual(Object.keys(row("SPACEX")), ["key", "symbol", "name", "price", "spread", "spreadPct", "confidence", "confidencePct", "confidenceBasis", "sources", "tradable", "pauseReason", "asOf", "ageS", "degraded", "reasons", "board", "lockedDiscountPct"]);
    assert.equal(row("SPACEX").board.price, 150.01);
    assert.deepEqual([row("ANTHROPIC").confidencePct, row("ANTHROPIC").confidenceBasis, row("ANTHROPIC").tradable], [0.5, "single-source floor", true]);
    assert.deepEqual([row("OPENAI").tradable, row("OPENAI").pauseReason, row("OPENAI").board], [false, "Issuers disagree by 29.9% (limit 1.0%)", null]);
  } finally { await close(); }
});

test("the board is read on its own: a failed read keeps the last one until it is too old to show", async () => {
  const s = { ...state(), board: null };
  const fixture = JSON.parse(readFileSync(new URL("../../../clients/equinox-v2/fixtures/v2.json", import.meta.url), "utf8"));
  const data = Buffer.from(fixture.samples.priceBoard.hex, "hex").toString("base64");
  await refreshBoard(s, async () => Response.json({ result: { value: { data: [data, "base64"] } } }));
  assert.equal(s.board!.slots[0].price, 93);
  const read = s.board;
  await assert.rejects(refreshBoard(s, async () => { throw new Error("rollup unreachable"); }), /rollup unreachable/);
  assert.equal(s.board, read);
  await refreshBoard(s, async () => Response.json({ result: { value: null } }));
  assert.equal(s.board, null);
  // Ten seconds without a successful read: no board, rather than a price that looks like the keeper stopped.
  const old = { ...state(), board: { ...state().board!, readAt: now - 60 } };
  const { base, close } = await serve(old);
  try {
    assert.equal((await (await fetch(`${base}/v1/index/SPACEX`)).json()).board, null);
  } finally { await close(); }
});

test("a replayed bad print is rejected and does not touch the live state", async () => {
  const s = state();
  const { base, close } = await serve(s);
  try {
    const clean = await (await fetch(`${base}/v1/index/SPACEX`)).json();
    const replay = await (await fetch(`${base}/v1/index/SPACEX?inject=spacex-bstocks-tokenized-stock:1.45`)).json();
    assert.ok(Math.abs(replay.price / clean.price - 1) < 0.0005);
    assert.equal(replay.baskets.listed.issuers.find((i: { id: string }) => i.id === "spacex-bstocks-tokenized-stock").used, false);
    // The board stays beside the untouched index.
    const diffs = [clean, await (await fetch(`${base}/v1/index/SPACEX?omit=spacex-xstocks&omit=spacex-reality-protocol`)).json()].map((b) => [b.price, b.board.diffPct]);
    assert.notEqual(diffs[0][0], diffs[1][0]);
    assert.ok(Math.abs(diffs[0][1] - diffs[1][1]) < 1e-9);
    assert.equal(s.quotes["spacex-bstocks-tokenized-stock"].usd, sample["spacex-bstocks-tokenized-stock"].usd);
    assert.equal((await fetch(`${base}/v1/index/SPACEX?inject=x`)).status, 400);
  } finally { await close(); }
});

test("CORS only for the Equinox origins; healthz follows the last fetch", async () => {
  const s = state();
  const { base, close } = await serve(s);
  try {
    const allowed = await fetch(`${base}/v1/index`, { headers: { origin: "https://equinox.ansht.workers.dev" } });
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://equinox.ansht.workers.dev");
    assert.equal((await allowed.json()).companies.length, Object.keys(companies).length);
    const other = await fetch(`${base}/v1/index`, { headers: { origin: "https://evil.example" } });
    assert.equal(other.headers.get("access-control-allow-origin"), null);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    s.fetchedAt = now - 3_600;
    assert.equal((await fetch(`${base}/healthz`)).status, 503);
    assert.match(await (await fetch(`${base}/`)).text(), /dash/);
    assert.match(await (await fetch(`${base}/index`)).text(), /dash/);
  } finally { await close(); }
});

test("poll keeps the last prices on a failed fetch and caps the history", async () => {
  const s = { ...state(), quotes: {}, fetchedAt: null };
  await poll(s, async () => fresh);
  assert.equal(s.lastError, null);
  for (let i = 0; i < 4; i++) await poll(s, async () => { throw new Error("HTTP 429"); });
  assert.equal(s.lastError, "HTTP 429");
  assert.equal(s.quotes, fresh);
  assert.equal(s.history.SPACEX.length, 3);
  assert.ok(s.history.SPACEX.every((p) => p.price! > 149));
  // Each point keeps the board price of its moment, and a gap once the keeper's post is past 10 s.
  assert.deepEqual([s.history.SPACEX[0].board, s.history.OPENAI[0].board], [150.01, null]);
  s.board = { slots: s.board!.slots.map((b) => ({ ...b, publishedAt: now - 30 })), readAt: Math.floor(Date.now() / 1000) };
  await poll(s, async () => fresh);
  assert.equal(s.history.SPACEX.at(-1)!.board, null);
});

test("poll drops history older than 24 hours", async () => {
  const s = { ...state(), historySize: 100 };
  s.history.SPACEX = [
    { t: now - 86_401, price: 1, spread: 0, asOf: now - 86_401, degraded: false, board: null },
    { t: now - 3_600, price: 2, spread: 0, asOf: now - 3_600, degraded: false, board: null },
  ];
  await poll(s, async () => fresh);
  assert.deepEqual(s.history.SPACEX.map((p) => p.price).slice(0, 1), [2]);
  assert.equal(s.history.SPACEX.length, 2);
});

test("a stalled poll cannot serve expired prices or history", async () => {
  const s = state();
  s.fetchedAt = now - 86_400;
  s.history.SPACEX = [{ t: s.fetchedAt, price: 140, spread: 0, asOf: s.fetchedAt, degraded: false, board: null }];
  const { base, close } = await serve(s);
  try {
    assert.deepEqual((await (await fetch(`${base}/v1/index/SPACEX/history`)).json()).points, []);
    assert.deepEqual(s.quotes, {});
    assert.equal((await (await fetch(`${base}/v1/index/SPACEX`)).json()).price, null);
    for (const inject of ["spacex-xstocks:Infinity", "spacex-xstocks:1:2", "anthropic-xstock:2"]) {
      assert.equal((await fetch(`${base}/v1/index/SPACEX?inject=${inject}`)).status, 400);
    }
  } finally { await close(); }
});
