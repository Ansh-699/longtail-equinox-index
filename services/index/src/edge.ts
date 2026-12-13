// A fixed, read-only upstream. No user cookies, headers or replay parameters reach the reporter.
import companies from "../baskets.json" with { type: "json" };
import quotes from "../test/fixtures/simple-price.json" with { type: "json" };
import { demoState } from "./demo.ts";
import { ATTRIBUTION, dashboardAsset, findCompany, freshLegacy, indexResponse, type State, type HistoryPoint } from "./server.ts";
import type { CompanyIndex } from "./index.ts";

const sample = demoState(companies, quotes);
const headers = { "cache-control": "no-store, no-transform", "x-content-type-options": "nosniff" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const unavailable = () => json({ error: "Live prices are unavailable. Try a replay or check back shortly." }, 503);

export async function readIndex(url: URL, now: number, upstream = fetch) {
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
    const res = await upstream("https://api.ansht.in" + path, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return unavailable();
    const data = await res.json();
    if (match?.[2]) {
      const points: HistoryPoint[] = data.points.filter((p: HistoryPoint) => Number.isSafeInteger(p.t) && p.t > now - 86400 && p.t <= now);
      // Older reporters return a price without the v1 publication time. Never chart it as current.
      for (const point of points) {
        if (point.onchain != null && !freshLegacy(point.onchain, point.onchainPublishedAt, point.t)) point.onchain = null;
      }
      return json({ symbol: data.symbol, points, attribution: ATTRIBUTION });
    }
    if (!Number.isSafeInteger(data.fetchedAt) || data.fetchedAt <= now - 86400 || data.fetchedAt > now + 30) return unavailable();
    const lastError = data.lastError ? "Price update failed." : null;
    if (!found) {
      for (const company of data.companies) {
        const snap = company.onchain;
        if (snap && !freshLegacy(snap.price, snap.publishedAt, now)) company.onchain = null;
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
    const state = { ...sample, quotes: prices, history: {}, fetchedAt: data.fetchedAt, lastError, onchain: { [company.symbol]: data.onchain } };
    const {status, body} = indexResponse(state, url, Math.max(now, observed));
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
    if (["/", "/index", "/index.html", "/sample/"].includes(path)) {
      const asset = await env.ASSETS.fetch(new URL("/index.html", url));
      return new Response(asset.body, {status: asset.status, headers: {
        ...headers, "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      }});
    }
    return readIndex(url, Math.floor(Date.now() / 1000));
  }
};
