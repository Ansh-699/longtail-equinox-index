import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { demoServer } from "../src/demo.ts";

test("offline replay uses a fixed sample clock and never serves the reporter endpoint", async () => {
  const server = demoServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(base + "/")).url, base + "/sample/");
    for (const path of ["/v1/index", "/v1/index/SPACEX", "/healthz"]) {
      assert.equal((await fetch(base + path)).status, 404);
    }
    const url = base + "/sample/v1/index/SPACEX";
    const original = await (await fetch(url)).json();
    assert.equal(original.ageS, 30);
    assert.equal(original.board, null); // invented prices have no board to compare with
    assert.equal(original.degraded, false);
    assert.deepEqual([original.confidenceBasis, original.sources, original.tradable, original.pauseReason], ["max deviation", 6, true, null]);
    const openai = await (await fetch(base + "/sample/v1/index/OPENAI")).json();
    assert.deepEqual([openai.tradable, openai.pauseReason], [false, "Issuers disagree by 29.9% (limit 1.0%)"]);
    // The replay uses the same rule: without Gate the furthest issuer is Tessera, $170 from $720.
    const fewer = await (await fetch(base + "/sample/v1/index/OPENAI?omit=openai-gate-pre-ipo")).json();
    assert.equal(fewer.pauseReason, "Issuers disagree by 23.6% (limit 1.0%)");
    const replay = await (await fetch(url + "?inject=spacex-bstocks-tokenized-stock:1.45")).json();
    assert.match(replay.baskets.listed.issuers[1].reason, /outlier/);
    assert.deepEqual(replay.baseline, { price: original.price, degraded: false });
    assert.deepEqual(replay.outages, original.outages);
    assert.deepEqual(original.outages.map((o: {id:string}) => o.id),
      original.baskets.listed.issuers.filter((q: {used:boolean}) => q.used).map((q: {id:string}) => q.id));
    for (const row of original.outages) {
      const isolated = await (await fetch(url + "?omit=" + row.id)).json();
      assert.equal(row.price, isolated.price);
      assert.equal(row.degraded, isolated.degraded);
      assert.deepEqual(isolated.baseline, original.baseline);
    }
    for (const factor of ["0.001", "101"]) {
      assert.equal((await fetch(url + "?inject=spacex-xstocks:" + factor)).status, 400);
    }
    const past = await (await fetch(url + "/history")).json();
    assert.equal(past.points.length, 288);
    assert.equal(past.points.at(-1).price, original.price);
    assert(past.points.every((point: {t: number}) => point.t > original.fetchedAt - 86400));
    const losses = original.baskets.listed.issuers.slice(0,3).map((row: {id:string}) => "omit=" + row.id);
    const outage = await (await fetch(url + "?" + losses.join("&"))).json();
    assert.equal(outage.rules.listed.quorum,4);
    assert.equal(outage.degraded,true);
    assert.deepEqual(outage.outages, original.outages);
    assert.equal(outage.baskets.listed.issuers[0].weight,0);
    assert.equal((await fetch(url + "?omit=bad-id")).status,400);
    assert.equal((await fetch(url + "?omit=spacex-xstocks&inject=spacex-xstocks:2")).status,400);
    assert.deepEqual(await (await fetch(url + "/history")).json(),past);
    assert.deepEqual(await (await fetch(url)).json(), original);
  } finally {
    server.close();
  }
});
