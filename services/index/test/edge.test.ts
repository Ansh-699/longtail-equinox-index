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
  assert.equal((await readIndex(url(path), now + 86400, async () => Response.json(original))).status, 503);
  const history = await readIndex(url(path+"/history"), now, async () =>
    Response.json({points:[{t:now - 86400}, {t:now - 1}, {t:now + 1}]}));
  assert.deepEqual((await history.json()).points, [{t:now - 1}]);
  assert.equal((await readIndex(url("/v1/index/UNKNOWN"), now, async () => assert.fail())).status, 404);
  assert.equal((await edge.fetch(new Request(url(path), {method:"POST"}), {ASSETS:{fetch}})).status, 405);
});
