// Equinox Index service: polls CoinGecko, serves the index per company, its
// history and a dashboard, with the v2 price board's price beside it (read
// from the rollup every 2 s). Zero runtime dependencies (Node 24, type stripping).
//
//   GET /v1/index                     every company, summary
//   GET /v1/index/:symbol             one company (SPACEX or SPACEX-PERP); ?inject=<coingecko-id>:<factor> replays a bad print
//   GET /v1/index/:symbol/history     ring buffer of past values
//   GET /healthz                      200 while CoinGecko answers, else 503
//   GET / or /index                   dashboard (public/index.html); /index lets it share a host behind a path proxy

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { DEFAULT_POLL_S, fetchPrices, planFromEnv } from "./coingecko.ts";
import { boardView, readBoard, type BoardConfig, type BoardRead } from "./board.ts";
import { computeCompany, type Company, type Quotes } from "./index.ts";

const MAX_HISTORY_AGE_S = 86_400;
const BOARD_POLL_MS = 2_000;
export const ATTRIBUTION = { text: "Powered by CoinGecko", credit: "Data by CoinGecko API", url: "https://www.coingecko.com/en/api" };

export type State = {
  companies: Record<string, Company>;
  quotes: Quotes;
  fetchedAt: number | null;
  lastError: string | null;
  /** Where the v2 price board is (v2.json); null where there is none to read, as in the sample. */
  v2: BoardConfig | null;
  /** The last successful read of it. */
  board: BoardRead | null;
  history: Record<string, HistoryPoint[]>;
  historySize: number;
  pollS: number;
};
/** `board` is the v2 board price at `t`, null when it was unread or stale. */
export type HistoryPoint = { t: number; price: number | null; spread: number; asOf: number | null; degraded: boolean; board: number | null };

const nowS = () => Math.floor(Date.now() / 1000);

export function findCompany(state: State, symbol: string): [string, Company] | undefined {
  const wanted = symbol.toUpperCase();
  return Object.entries(state.companies).find(([key, company]) => key === wanted || company.symbol === wanted);
}

/** The index as of `now`, with the v2 board's price beside it. `inject` multiplies one token's price (replay only). */
export function view(state: State, key: string, now: number, inject?: { id: string; factor: number }, omitted: string[] = []) {
  const company = state.companies[key];
  let quotes = state.quotes;
  if (inject && quotes[inject.id]?.usd != null) quotes = { ...quotes, [inject.id]: { ...quotes[inject.id], usd: quotes[inject.id].usd! * inject.factor } };
  if (omitted.length) {
    quotes = { ...quotes };
    for (const id of omitted) delete quotes[id];
  }
  const index = computeCompany(company, quotes, now);
  return {
    ...index,
    key,
    ageS: index.asOf == null ? null : now - index.asOf,
    board: boardView(state.v2, state.board, company.symbol, index.price, now),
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
  const name = path.slice(1);
  // The docs page's diagrams, built by docs/v2/build-docs.py.
  return assetTypes.get(name) ?? (/^docs\/[a-z0-9-]+\.svg$/.test(name) ? "image/svg+xml" : undefined);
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
        const { symbol, name, price, spread, spreadPct, confidence, confidencePct, confidenceBasis, sources, tradable, pauseReason, asOf, ageS, degraded, reasons, board, lockedDiscountPct } = view(state, key, now);
        return { key, symbol, name, price, spread, spreadPct, confidence, confidencePct, confidenceBasis, sources, tradable, pauseReason, asOf, ageS, degraded, reasons, board, lockedDiscountPct };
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
  // The board is compared with the untouched index, whatever the replay.
  return send(200, { ...scenario, board: base.board, baseline: { price: base.price, degraded: base.degraded }, outages });
}

/** One read of the v2 board. A failed read keeps the last one, which `boardView` drops once it is too old. */
export async function refreshBoard(state: State, fetch = globalThis.fetch) {
  if (!state.v2) return;
  const slots = await readBoard(state.v2, fetch);
  state.board = slots && { slots, readAt: nowS() };
}

/** One poll: prices for every issuer in one call; history gets one point per company. */
export async function poll(state: State, fetchQuotes: (ids: string[]) => Promise<Quotes>) {
  const ids = [...new Set(Object.values(state.companies).flatMap((c) => Object.values(c.baskets).flatMap((b) => b.issuers.map((i) => i.id))))];
  try {
    state.quotes = await fetchQuotes(ids);
    state.fetchedAt = nowS();
    state.lastError = null;
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : String(error);
  }
  const now = nowS();
  expire(state, now);
  for (const key of Object.keys(state.companies)) {
    const v = view(state, key, now);
    const points = (state.history[key] ??= []);
    // A stale board price is not one the exchange opens positions on: leave a gap.
    points.push({ t: now, price: v.price, spread: v.spread, asOf: v.asOf, degraded: v.degraded, board: v.board && !v.board.stale ? v.board.price : null });
    if (points.length > state.historySize) points.splice(0, points.length - state.historySize);
  }
}

async function main() {
  const env = process.env;
  const plan = planFromEnv(env);
  const pollS = Number(env.INDEX_POLL_S) || DEFAULT_POLL_S[plan.plan];
  const companies = JSON.parse(readFileSync(new URL("../baskets.json", import.meta.url), "utf8")) as Record<string, Company>;
  const v2 = JSON.parse(readFileSync(new URL("../v2.json", import.meta.url), "utf8")) as BoardConfig;
  const state: State = { companies, quotes: {}, fetchedAt: null, lastError: null, v2, board: null, history: {}, historySize: Number(env.INDEX_HISTORY) || 2_880, pollS };
  const corsOrigins = (env.INDEX_CORS_ORIGINS ?? "https://equinox.ansht.workers.dev,http://localhost:3000,http://127.0.0.1:3000").split(",").map((o) => o.trim()).filter(Boolean);
  const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const fetchQuotes = (ids: string[]) => fetchPrices(ids, plan);
  const host = env.HOST ?? "127.0.0.1";
  const port = Number(env.PORT ?? 8787);
  createServer(handler(state, { corsOrigins, dashboard })).listen(port, host, () => console.log(`equinox-index on http://${host}:${port} (CoinGecko ${plan.plan} plan, every ${pollS}s)`));
  // The board has its own loop: it moves far more often than CoinGecko is polled.
  let boardError: string | null = null;
  const board = async () => {
    for (;;) {
      const error = await refreshBoard(state).then(() => (state.board ? null : "no price board at " + v2.board), (e) => (e instanceof Error ? e.message : String(e)));
      if (error !== boardError) console.error(error ? `board: ${error}` : "board: readable again");
      boardError = error;
      await new Promise((r) => setTimeout(r, BOARD_POLL_MS));
    }
  };
  void board();
  for (;;) {
    await poll(state, fetchQuotes);
    if (state.lastError) console.error(`poll: ${state.lastError}`);
    await new Promise((r) => setTimeout(r, pollS * 1000));
  }
}

if (import.meta.main) await main();
