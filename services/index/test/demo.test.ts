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
    assert.equal(original.onchain, null);
    assert.equal(original.degraded, false);
    const replay = await (await fetch(url + "?inject=spacex-bstocks-tokenized-stock:1.45")).json();
    assert.match(replay.baskets.listed.issuers[1].reason, /outlier/);
    const past = await (await fetch(url + "/history")).json();
    assert.equal(past.points.length, 288);
    assert.equal(past.points.at(-1).price, original.price);
    assert(past.points.every((point: {t: number}) => point.t > original.fetchedAt - 86400));
    const losses = original.baskets.listed.issuers.slice(0,3).map((row: {id:string}) => "omit=" + row.id);
    const outage = await (await fetch(url + "?" + losses.join("&"))).json();
    assert.equal(outage.rules.listed.quorum,4);
    assert.equal(outage.degraded,true);
    assert.equal(outage.baskets.listed.issuers[0].weight,0);
    assert.equal((await fetch(url + "?omit=bad-id")).status,400);
    assert.equal((await fetch(url + "?omit=spacex-xstocks&inject=spacex-xstocks:2")).status,400);
    assert.deepEqual(await (await fetch(url + "/history")).json(),past);
    assert.deepEqual(await (await fetch(url)).json(), original);
  } finally {
    server.close();
  }
});
