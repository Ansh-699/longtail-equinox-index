// Equinox Index service: polls CoinGecko, serves the index per company, its
// history and a dashboard. Zero runtime dependencies (Node 24, type stripping).
//
//   GET /v1/index                     every company, summary
//   GET /v1/index/:symbol             one company (SPACEX or SPACEX-PERP); ?inject=<coingecko-id>:<factor> replays a bad print
//   GET /v1/index/:symbol/history     ring buffer of past values
//   GET /healthz                      200 while CoinGecko answers, else 503
//   GET / or /index                   dashboard (public/index.html); /index lets it share a host behind a path proxy

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { DEFAULT_POLL_S, fetchPrices, planFromEnv } from "./coingecko.ts";
import { computeCompany, type Company, type Quotes } from "./index.ts";
import { readSnapshot, type Snapshot } from "./onchain.ts";

const MAX_HISTORY_AGE_S = 86_400;
export const ATTRIBUTION = { text: "Powered by CoinGecko", credit: "Data by CoinGecko API", url: "https://www.coingecko.com/en/api" };

export type State = {
  companies: Record<string, Company>;
  /** Symbol (e.g. SPACEX-PERP) to its oracle snapshot address. */
  snapshots: Record<string, string>;
  quotes: Quotes;
  fetchedAt: number | null;
  lastError: string | null;
  onchain: Record<string, Snapshot | null>;
  history: Record<string, HistoryPoint[]>;
  historySize: number;
  pollS: number;
};
export type HistoryPoint = { t: number; price: number | null; spread: number; asOf: number | null; degraded: boolean; onchain: number | null; onchainPublishedAt?: number };

const nowS = () => Math.floor(Date.now() / 1000);

// Match the v1 program's V3_MAX_ORACLE_AGE_SECONDS at the time of observation.
export function freshLegacy(price: number | null, publishedAt: number | undefined, observedAt: number) {
  return price != null && Number.isFinite(price) && price > 0 && publishedAt != null &&
    Number.isSafeInteger(publishedAt) && publishedAt <= observedAt && observedAt - publishedAt <= 10;
}

export function findCompany(state: State, symbol: string): [string, Company] | undefined {
  const wanted = symbol.toUpperCase();
  return Object.entries(state.companies).find(([key, company]) => key === wanted || company.symbol === wanted);
}

/** The index as of `now`, with the chain's price beside it. `inject` multiplies one token's price (replay only). */
export function view(state: State, key: string, now: number, inject?: { id: string; factor: number }, omitted: string[] = []) {
  const company = state.companies[key];
  let quotes = state.quotes;
  if (inject && quotes[inject.id]?.usd != null) quotes = { ...quotes, [inject.id]: { ...quotes[inject.id], usd: quotes[inject.id].usd! * inject.factor } };
  if (omitted.length) {
    quotes = { ...quotes };
    for (const id of omitted) delete quotes[id];
  }
  const index = computeCompany(company, quotes, now);
  const snap = state.onchain[company.symbol];
  return {
    ...index,
    key,
    ageS: index.asOf == null ? null : now - index.asOf,
    onchain: snap && freshLegacy(snap.price, snap.publishedAt, now)
      ? { price: snap.price, confidence: snap.confidence, publishedAt: snap.publishedAt, ageS: now - snap.publishedAt, diffPct: index.price ? (snap.price / index.price - 1) * 100 : null }
      : null,
    injected: inject ?? null,
    omitted,
    rules: Object.fromEntries(Object.entries(company.baskets).map(([name, { quorum, maxAgeS, weightCap }]) =>
      [name, { quorum, maxAgeS, weightCap }])),
    fetchedAt: state.fetchedAt,
    lastError: state.lastError,
    attribution: ATTRIBUTION,
  };
}

// Run on reads too. A failed or stalled fetch must not extend the cache.
function expire(state: State, now: number) {
  if (state.fetchedAt != null && now - state.fetchedAt >= MAX_HISTORY_AGE_S) {
    state.quotes = {};
    state.fetchedAt = null;
  }
  for (const points of Object.values(state.history)) {
    while (points.length && now - points[0].t >= MAX_HISTORY_AGE_S) points.shift();
  }
}

function corsOrigin(origin: string | undefined, allowed: string[]): string | null {
  return origin && allowed.includes(origin) ? origin : null;
}

const assetTypes = new Map([
  ["market.css", "text/css"], ["orbit.js", "text/javascript"], ["orbit.webp", "image/webp"],
  ["manrope.woff2", "font/woff2"], ["Manrope-OFL.txt", "text/plain"],
  ["spacex.png", "image/png"], ["openai.png", "image/png"], ["anthropic.png", "image/png"], ["tesla.svg", "image/svg+xml"],
]);

export function dashboardAsset(path: string) {
  return assetTypes.get(path.slice(1));
}

export function handler(state: State, options: { corsOrigins: string[]; dashboard: string }, clock = nowS) {
  return (request: IncomingMessage, response: ServerResponse) => {
    const url = URL.parse(request.url ?? "/", "http://localhost");
    if (!url) return response.writeHead(400).end();
    const origin = corsOrigin(request.headers.origin, options.corsOrigins);
    const send = (status: number, body: unknown, type = "application/json") => {
      const headers: Record<string, string> = { "content-type": type, "cache-control": "no-store", vary: "Origin" };
      if (origin) headers["access-control-allow-origin"] = origin;
      response.writeHead(status, headers);
      response.end(type === "application/json" ? JSON.stringify(body) : String(body));
    };
    if (request.method === "OPTIONS") {
      response.writeHead(204, { ...(origin ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET", "access-control-max-age": "86400" } : {}), vary: "Origin" });
      return response.end();
    }
    if (request.method !== "GET") return send(405, { error: "GET only" });
    const mime = dashboardAsset(url.pathname);
    if (mime) {
      const bytes = readFileSync(new URL("../public" + url.pathname, import.meta.url));
      response.writeHead(200, { "content-type": mime, "x-content-type-options": "nosniff" });
      return response.end(bytes);
    }
    const now = clock();
    expire(state, now);
    if (url.pathname === "/" || url.pathname === "/index" || url.pathname === "/index.html") return send(200, options.dashboard, "text/html; charset=utf-8");
    if (url.pathname === "/healthz") {
      const fresh = state.fetchedAt != null && now - state.fetchedAt <= state.pollS * 3 + 30;
      return send(fresh ? 200 : 503, { ok: fresh, fetchedAt: state.fetchedAt, lastError: state.lastError });
    }
    const { status, body } = indexResponse(state, url, now);
    return send(status, body);
  };
}

/** Shared read-only routes for the reporter and the Cloudflare dashboard. */
export function indexResponse(state: State, url: URL, now: number) {
  const send = (status: number, body: unknown) => ({status, body});
  if (url.pathname === "/v1/index") {
    return send(200, {
      companies: Object.keys(state.companies).map((key) => {
        const { symbol, name, price, spread, spreadPct, confidence, asOf, ageS, degraded, reasons, onchain, lockedDiscountPct } = view(state, key, now);
        return { key, symbol, name, price, spread, spreadPct, confidence, asOf, ageS, degraded, reasons, onchain, lockedDiscountPct };
      }),
      fetchedAt: state.fetchedAt, lastError: state.lastError, attribution: ATTRIBUTION,
    });
  }
  const match = url.pathname.match(/^\/v1\/index\/([A-Za-z0-9-]+)(\/history)?$/);
  const found = match && findCompany(state, match[1]);
  if (!found) return send(404, { error: "unknown symbol", symbols: Object.values(state.companies).map((c) => c.symbol) });
  if (match[2]) return send(200, { symbol: found[1].symbol, points: state.history[found[0]] ?? [], attribution: ATTRIBUTION });
  // Outage experiments run on a copy. They never enter the history or the reporter feed.
  const ids = new Set(Object.values(found[1].baskets).flatMap(b => b.issuers.map(i => i.id)));
  const omitted = [...new Set(url.searchParams.getAll("omit"))];
  if (omitted.some(id => !ids.has(id))) return send(400, { error: "Choose issuers in this company." });
  const injectParam = url.searchParams.get("inject");
  let inject: { id: string; factor: number } | undefined;
  if (injectParam != null) {
    const [id, value, extra] = injectParam.split(":");
    const factor = Number(value);
    if (!ids.has(id) || omitted.includes(id) || extra != null || !Number.isFinite(factor) || factor < 0.01 || factor > 100)
      return send(400, { error: "Choose an issuer in this company and a multiplier from 0.01 to 100, e.g. spacex-xstocks:1.45" });
    inject = { id, factor };
  }
  // Single-source outages always start from the untouched quote set at the same instant.
  const [key] = found;
  const base = view(state, key, now);
  const scenario = inject || omitted.length ? view(state, key, now, inject, omitted) : base;
  const c = base.conversion;
  const rows = Object.entries(base.baskets).flatMap(([name, basket]) => {
    const active = c ? (name === c.from && c.weight < 1) || (name === c.to && c.weight > 0) : name === base.source;
    return active ? basket.issuers.filter(row => row.used) : [];
  });
  const outages = rows.map(({ id, issuer }) => {
    const { price, degraded } = view(state, key, now, undefined, [id]);
    return { id, issuer, price, degraded };
  });
  return send(200, { ...scenario, baseline: { price: base.price, degraded: base.degraded }, outages });
}

/** One poll: prices for every issuer in one call, then the snapshots; history gets one point per company. */
export async function poll(state: State, fetchQuotes: (ids: string[]) => Promise<Quotes>, rpcUrl: string) {
  const ids = [...new Set(Object.values(state.companies).flatMap((c) => Object.values(c.baskets).flatMap((b) => b.issuers.map((i) => i.id))))];
  try {
    state.quotes = await fetchQuotes(ids);
    state.fetchedAt = nowS();
    state.lastError = null;
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : String(error);
  }
  await Promise.all(Object.entries(state.snapshots).map(async ([symbol, address]) => {
    state.onchain[symbol] = await readSnapshot(rpcUrl, address).catch(() => state.onchain[symbol] ?? null);
  }));
  const now = nowS();
  expire(state, now);
  for (const key of Object.keys(state.companies)) {
    const v = view(state, key, now);
    const points = (state.history[key] ??= []);
    points.push({ t: now, price: v.price, spread: v.spread, asOf: v.asOf, degraded: v.degraded,
      onchain: v.onchain?.price ?? null, onchainPublishedAt: v.onchain?.publishedAt });
    if (points.length > state.historySize) points.splice(0, points.length - state.historySize);
  }
}

async function main() {
  const env = process.env;
  const plan = planFromEnv(env);
  const pollS = Number(env.INDEX_POLL_S) || DEFAULT_POLL_S[plan.plan];
  const companies = JSON.parse(readFileSync(new URL("../baskets.json", import.meta.url), "utf8")) as Record<string, Company>;
  const deployment = JSON.parse(readFileSync(env.EQUINOX_DEPLOYMENT ?? new URL("../../../config/equinox-deployment.json", import.meta.url), "utf8"));
  const snapshots = Object.fromEntries((deployment.markets ?? []).map((m: { symbol: string; oracleSnapshot: string }) => [m.symbol, m.oracleSnapshot]));
  const state: State = { companies, snapshots, quotes: {}, fetchedAt: null, lastError: null, onchain: {}, history: {}, historySize: Number(env.INDEX_HISTORY) || 2_880, pollS };
  const rpcUrl = env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
  const corsOrigins = (env.INDEX_CORS_ORIGINS ?? "https://equinox.ansht.workers.dev,http://localhost:3000,http://127.0.0.1:3000").split(",").map((o) => o.trim()).filter(Boolean);
  const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const fetchQuotes = (ids: string[]) => fetchPrices(ids, plan);
  const host = env.HOST ?? "127.0.0.1";
  const port = Number(env.PORT ?? 8787);
  createServer(handler(state, { corsOrigins, dashboard })).listen(port, host, () => console.log(`equinox-index on http://${host}:${port} (CoinGecko ${plan.plan} plan, every ${pollS}s)`));
  for (;;) {
    await poll(state, fetchQuotes, rpcUrl);
    if (state.lastError) console.error(`poll: ${state.lastError}`);
    await new Promise((r) => setTimeout(r, pollS * 1000));
  }
}

if (import.meta.main) await main();
