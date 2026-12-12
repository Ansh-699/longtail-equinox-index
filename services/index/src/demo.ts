// Local dashboard only. Keep invented prices off the reporter's /v1/index routes.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { computeCompany } from "./index.ts";
import { handler, type State } from "./server.ts";

export function demoState(companies: State["companies"], quotes: State["quotes"]): State {
  const asOf = quotes["spacex-xstocks"].last_updated_at! + 30;
  const state: State = {
    companies, snapshots: {}, quotes, fetchedAt: asOf,
    lastError: null, onchain: {}, history: {}, historySize: 0, pollS: 0,
  };
  // Deterministic five-minute scenarios, anchored at the exact fixture price.
  for (const [key, company] of Object.entries(state.companies)) {
    let seed = key.charCodeAt(1);
    let scale = 1;
    const points = [];
    for (let i = 0; i < 288; i++) {
      const t = asOf - i * 300;
      const scenario = Object.fromEntries(Object.entries(quotes).map(([id, quote]) =>
        [id, { ...quote, usd: quote.usd! * scale, last_updated_at: quote.last_updated_at! - i * 300 }]));
      const { price, spread, asOf: published, degraded } = computeCompany(company, scenario, t);
      points.push({ t, price, spread, asOf: published, degraded, onchain: null });
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      scale *= 1 + (seed / 2 ** 32 - 0.54) * 0.005;
    }
    state.history[key] = points.reverse();
  }
  return state;
}

export function demoServer() {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
  const state = demoState(JSON.parse(read("../baskets.json")), JSON.parse(read("../test/fixtures/simple-price.json")));
  const sample = handler(state, { corsOrigins: [], dashboard: read("../public/index.html") }, () => state.fetchedAt!);
  return createServer((req, res) => {
    if (req.url === "/") return res.writeHead(302, { location: "/sample/" }).end();
    if (!req.url?.startsWith("/sample/")) return res.writeHead(404).end();
    req.url = req.url.slice("/sample".length);
    sample(req, res);
  });
}

if (import.meta.main) {
  demoServer().listen(8791, "127.0.0.1", () => console.log("Equinox Index · sample prices · http://127.0.0.1:8791/sample/"));
}
