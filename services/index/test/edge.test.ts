import assert from "node:assert/strict";
import test from "node:test";
import edge, { readIndex } from "../src/edge.ts";

const url = (path:string) => new URL(path, "https://equinox.ansht.in");

test("isolated replay and read-only live pricing share the same rules", async () => {
  const path = "/v1/index/SPACEX";
  const original = await (await readIndex(url("/sample"+path), 0, async () => assert.fail())).json();
  const now = original.fetchedAt;
  let upstreamURL;
  const result = await readIndex(url(path+"?omit=spacex-xstocks&inject=spacex-bstocks-tokenized-stock:1.45"), now, async input => {
    upstreamURL = input;
    return Response.json(original);
  });
  assert.equal(upstreamURL, "https://api.ansht.in"+path);
  assert.equal(result.headers.get("cache-control"), "no-store, no-transform");
  const data = await result.json();
  assert.deepEqual(data.omitted, ["spacex-xstocks"]);
  assert.equal(data.rules.listed.quorum, 4);
  assert.match(data.baskets.listed.issuers[1].reason, /outlier/);
  for (const route of [path, "/v1/index"]) {
    assert.equal((await readIndex(url(route), now + 180, async () => Response.json(original))).status, 503);
  }
  const history = await readIndex(url(path+"/history"), now, async () =>
    Response.json({points:[{t:now - 86400}, {t:now - 1}, {t:now + 1}]}));
  assert.deepEqual((await history.json()).points, [{t:now - 1}]);
  assert.equal((await readIndex(url("/v1/index/UNKNOWN"), now, async () => assert.fail())).status, 404);
  assert.equal((await edge.fetch(new Request(url(path), {method:"POST"}), {ASSETS:{fetch}})).status, 405);
});

test("the Worker reads the board itself and never passes on the retired v1 oracle", async () => {
  const path = "/v1/index/SPACEX";
  const live = await (await readIndex(url("/sample" + path), 0, async () => assert.fail(), async () => assert.fail())).json();
  assert.equal(live.board, null); // invented prices have no board
  const now = live.fetchedAt;
  const slot = (price: number, publishedAt: number) => ({ price, confidence: 0.14, publishedAt, sequence: 9, mode: 1 });
  const slots = [slot(720, now - 2), slot(0, 0), slot(150.3, now - 11), slot(300, now - 10)];
  let reads = 0;
  const board = async () => { reads++; return slots; };
  // An older reporter still sends `onchain` and none of the new fields.
  const legacy = { price: 124, publishedAt: now - 1 };

  const summary = await (await readIndex(url("/v1/index"), now, async () => Response.json({
    fetchedAt: now, companies: [{ symbol: "SPACEX-PERP", price: 150, onchain: legacy }, { symbol: "ANTHROPIC-PERP", price: 70, onchain: legacy }, { symbol: "TSLA-PERP", price: 300 }],
  }), board)).json();
  assert.deepEqual(summary.companies.map((c: { board: { price: number; stale: boolean } | null }) => c.board && [c.board.price, c.board.stale]), [[150.3, true], null, [300, false]]);
  assert.ok(summary.companies.every((c: object) => !("onchain" in c)));

  const body = await (await readIndex(url(path), now, async () => Response.json({ ...live, onchain: legacy }), board)).json();
  assert.equal(body.price, live.price);
  assert.ok(!("onchain" in body));
  assert.deepEqual([body.board.price, body.board.ageS, body.board.stale, body.board.mode, body.board.sequence], [150.3, 11, true, "reduce-only", 9]);
  assert.ok(Math.abs(body.board.diffPct - 0.2) < 1e-9);
  // The Worker applies its own confidence rule to the reporter's quotes, whatever the reporter said.
  const capped = await (await readIndex(url("/sample/v1/index/OPENAI"), 0, async () => assert.fail())).json();
  const openai = await (await readIndex(url("/v1/index/OPENAI"), now, async () => Response.json({ ...capped, confidence: 6.48, tradable: true, pauseReason: null }), board)).json();
  assert.deepEqual([openai.confidence, openai.tradable, openai.pauseReason, openai.board.stale], [215, false, "Issuers disagree by 29.9% (limit 1.0%)", false]);
  assert.equal(reads, 3);

  // An unreadable board is null; the index is still served.
  const dark = await (await readIndex(url(path), now, async () => Response.json(live), async () => null)).json();
  assert.deepEqual([dark.price, dark.board], [live.price, null]);

  const t = now - 600;
  const history = await readIndex(url(path + "/history"), now, async () => Response.json({
    points: [{ t, price: 155, board: 155.1 }, { t, price: 155, board: null }, { t, price: 155, onchain: 124, onchainPublishedAt: t - 1 }],
  }), async () => assert.fail());
  assert.deepEqual((await history.json()).points, [{ t, price: 155, board: 155.1 }, { t, price: 155, board: null }, { t, price: 155 }]);
});

test("live and sample dashboards resolve the same public assets only", async () => {
  const env = { ASSETS: { fetch: async (input: RequestInfo | URL) => new Response(String(input)) } };
  for (const prefix of ["", "/sample"]) {
    for (const file of ["orbit.js", "market.css", "manrope.woff2", "orbit.webp"]) {
      const asset = await edge.fetch(new Request(url(prefix+"/"+file)), env);
      assert.equal(await asset.text(), url("/"+file).href);
    }
    const unknown = await edge.fetch(new Request(url(prefix+"/src/edge.ts")), env);
    assert.equal(unknown.status, 404);
  }
});

test("the docs page and its diagrams are served, nothing else under /docs", async () => {
  const env = { ASSETS: { fetch: async (input: RequestInfo | URL) => new Response(String(input)) } };
  for (const path of ["/docs", "/docs/"]) {
    const page = await edge.fetch(new Request(url(path)), env);
    assert.equal(await page.text(), url("/docs.html").href);
    assert.match(page.headers.get("content-type") ?? "", /text\/html/);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  }
  const svg = await edge.fetch(new Request(url("/docs/system-overview.svg")), env);
  assert.equal(await svg.text(), url("/docs/system-overview.svg").href);
  for (const path of ["/docs/../src/edge.ts", "/docs/x.js", "/docs.html"]) {
    assert.equal((await edge.fetch(new Request(url(path)), env)).status, 404);
  }
});
