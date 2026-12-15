// A fixed, read-only upstream. No user cookies, headers or replay parameters reach the reporter.
import companies from "../baskets.json" with { type: "json" };
import quotes from "../test/fixtures/simple-price.json" with { type: "json" };
import v2 from "../v2.json" with { type: "json" };
import { boardView, readBoard, type BoardSlot } from "./board.ts";
import { demoState } from "./demo.ts";
import { ATTRIBUTION, dashboardAsset, findCompany, indexResponse, type State, type HistoryPoint } from "./server.ts";
import type { CompanyIndex } from "./index.ts";

const sample = demoState(companies, quotes);
const headers = { "cache-control": "no-store, no-transform", "x-content-type-options": "nosniff" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const unavailable = () => json({ error: "Live prices are unavailable. Try a replay or check back shortly." }, 503);

// The Worker reads the board itself, so the browser never calls the rollup. One read serves two seconds of requests.
const BOARD_CACHE_MS = 2_000;
let lastBoard: { at: number; slots: BoardSlot[] | null } | undefined;
async function liveBoard() {
  const at = Date.now();
  if (lastBoard && at - lastBoard.at < BOARD_CACHE_MS) return lastBoard.slots;
  const slots = await readBoard(v2).catch(() => null);
  lastBoard = { at, slots };
  return slots;
}

/** `board` reads the price board's slots; the default reads none, so only the Worker's own handler reaches the rollup. */
export async function readIndex(url: URL, now: number, upstream = fetch, board: () => Promise<BoardSlot[] | null> = async () => null) {
  if (url.pathname.startsWith("/sample/")) {
    url.pathname = url.pathname.slice("/sample".length);
    const {status, body} = indexResponse(sample, url, sample.fetchedAt!);
    return json(body, status);
  }
  const path = url.pathname;
  const match = path.match(/^\/v1\/index\/([A-Za-z0-9-]+)(\/history)?$/);
  const found = match && findCompany(sample, match[1]);
  if (!found && path !== "/v1/index") return json({ error: "Unknown index route." }, 404);
  try {
    const [res, slots] = await Promise.all([
      upstream("https://api.ansht.in" + path, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15000) }),
      match?.[2] ? null : board(),
    ]);
    if (!res.ok) return unavailable();
    const data = await res.json();
    if (match?.[2]) {
      const points: HistoryPoint[] = data.points.filter((p: HistoryPoint) => Number.isSafeInteger(p.t) && p.t > now - 86400 && p.t <= now);
      // Reporters from before the v2 board sent the retired v1 oracle's price. It is not the board's.
      for (const point of points as (HistoryPoint & { onchain?: unknown; onchainPublishedAt?: unknown })[]) {
        delete point.onchain;
        delete point.onchainPublishedAt;
      }
      return json({ symbol: data.symbol, points, attribution: ATTRIBUTION });
    }
    if (!Number.isSafeInteger(data.fetchedAt) || data.fetchedAt <= now - 180 || data.fetchedAt > now + 30) return unavailable();
    const lastError = data.lastError ? "Price update failed." : null;
    const read = slots && { slots, readAt: now };
    if (!found) {
      // The reporter's rows as they are, with this Worker's own reading of the board.
      for (const company of data.companies) {
        delete company.onchain;
        company.board = boardView(v2, read, company.symbol, company.price, now);
      }
      return json({companies: data.companies, fetchedAt: data.fetchedAt, lastError, attribution: ATTRIBUTION});
    }
    const [key, company] = found;
    if (data.symbol !== company.symbol || data.injected || data.omitted?.length) return unavailable();
    // The existing reporter exposes issuer ages rather than raw timestamps.
    const observed = data.asOf != null && data.ageS != null ? data.asOf + data.ageS : data.fetchedAt;
    const prices: State["quotes"] = {};
    for (const basket of Object.values((data as CompanyIndex).baskets)) {
      for (const row of basket.issuers) {
        if (row.raw != null && row.ageS != null && observed - row.ageS > now - 86400)
          prices[row.id] = { usd: row.raw, usd_24h_vol: row.volume, last_updated_at: observed - row.ageS };
      }
    }
    const at = Math.max(now, observed);
    const state: State = { ...sample, quotes: prices, history: {}, fetchedAt: data.fetchedAt, lastError, v2, board: slots && { slots, readAt: at } };
    const {status, body} = indexResponse(state, url, at);
    return json(body, status);
  } catch {
    return unavailable();
  }
}

export default {
  async fetch(request: Request, env: { ASSETS: { fetch: typeof fetch } }) {
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    const url = new URL(request.url);
    const path = url.pathname;
    const resource = path.startsWith("/sample/") ? path.slice("/sample".length) : path;
    if (dashboardAsset(resource)) return env.ASSETS.fetch(new URL(resource, url));
    if (path === "/favicon.ico") return new Response(null, {status: 204});
    if (path === "/v2" || path === "/v2/") return Response.redirect("https://equinox.ansht.workers.dev/v2", 302);
    if (path === "/sample") return Response.redirect(new URL("/sample/" + url.search, url), 302);
    const page = ["/", "/index", "/index.html", "/sample/"].includes(path) ? "/index.html" : path === "/docs" || path === "/docs/" ? "/docs.html" : null;
    if (page) {
      const asset = await env.ASSETS.fetch(new URL(page, url));
      return new Response(asset.body, {status: asset.status, headers: {
        ...headers, "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      }});
    }
    return readIndex(url, Math.floor(Date.now() / 1000), fetch, liveBoard);
  }
};
