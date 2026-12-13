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

test("the legacy comparison requires a fresh publication at each observation", async () => {
  const path = "/v1/index/SPACEX";
  const live = await (await readIndex(url("/sample" + path), 0, async () => assert.fail())).json();
  const now = live.fetchedAt;
  const stale = { price: 123, publishedAt: now - 11 };
  const current = { price: 124, publishedAt: now - 10 };
  const summary = await readIndex(url("/v1/index"), now, async () => Response.json({
    fetchedAt: now, companies: [{onchain: stale}, {onchain: current}],
  }));
  assert.deepEqual((await summary.json()).companies, [{onchain: null}, {onchain: current}]);
  for (const onchain of [stale, current]) {
    const response = await readIndex(url(path), now, async () => Response.json({...live, onchain}));
    const body = await response.json();
    assert.equal(body.price, live.price);
    assert.equal(body.onchain?.price, onchain === current ? current.price : undefined);
  }
  const t = now - 600;
  const history = await readIndex(url(path + "/history"), now, async () => Response.json({
    points: [undefined, t - 11, t - 10, t + 1].map(onchainPublishedAt => ({ t, price: 155, onchain: 124, onchainPublishedAt })),
  }));
  const {points} = await history.json();
  assert.deepEqual(points.map((p: {onchain: number | null}) => p.onchain), [null, null, 124, null]);
  assert.ok(points.every((p: {price: number}) => p.price === 155));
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
