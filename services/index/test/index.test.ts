import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { computeBasket, computeCompany, type Company, type Quotes } from "../src/index.ts";

const baskets = JSON.parse(readFileSync(new URL("../baskets.json", import.meta.url), "utf8"));
// Invented prices and volumes in the shape of /simple/price.
const sample: Quotes = JSON.parse(readFileSync(new URL("./fixtures/simple-price.json", import.meta.url), "utf8"));
const asOf = sample["spacex-xstocks"].last_updated_at!;
const now = asOf + 30;
const copy = (): Quotes => structuredClone(sample);

test("the SpaceX basket: six issuers, one price inside their range", () => {
  const index = computeBasket(baskets.SPACEX.baskets.listed, sample, now);
  assert.equal(index.degraded, false);
  assert.equal(index.issuers.filter((i) => i.used).length, 6);
  assert.ok(index.price! >= 149.86 && index.price! <= 150.12, `${index.price}`);
  // Half the range of the used issuers: (150.12 - 149.86) / 2.
  assert.ok(Math.abs(index.spread - 0.13) < 1e-9, `${index.spread}`);
  assert.equal(index.asOf, asOf);
});

test("a 45% bad print from one issuer leaves the index unmoved", () => {
  const clean = computeBasket(baskets.SPACEX.baskets.listed, sample, now);
  const bad = copy();
  bad["spacex-bstocks-tokenized-stock"].usd! *= 1.45; // the largest volume in the basket
  const index = computeBasket(baskets.SPACEX.baskets.listed, bad, now);
  // Dropping the issuer shifts the median among the other five by cents, not by 45%.
  assert.ok(Math.abs(index.price! / clean.price! - 1) < 0.0005, `${clean.price} -> ${index.price}`);
  const row = index.issuers.find((i) => i.id === "spacex-bstocks-tokenized-stock")!;
  assert.equal(row.used, false);
  assert.match(row.reason!, /outlier/);
  assert.equal(index.degraded, false); // five of six still make the quorum of four
});

test("a bad print on the low side is rejected too", () => {
  const bad = copy();
  bad["spacex-robinhood-tokenized-stock"].usd! *= 0.55;
  const index = computeBasket(baskets.SPACEX.baskets.listed, bad, now);
  assert.equal(index.issuers.find((i) => i.id === "spacex-robinhood-tokenized-stock")!.used, false);
  assert.ok(index.price! > 149);
});

test("losing the quorum reports degraded", () => {
  const thin = copy();
  for (const id of ["spacex-xstocks", "spacex-bstocks-tokenized-stock", "spacex-ondo-tokenized-stock"]) delete thin[id];
  const index = computeBasket(baskets.SPACEX.baskets.listed, thin, now);
  assert.equal(index.degraded, true);
  assert.ok(index.reasons.some((r) => r.includes("quorum")), index.reasons.join());
  assert.equal(index.issuers.find((i) => i.id === "spacex-xstocks")!.reason, "missing");
  // Nothing at all: no price, still degraded.
  const none = computeBasket(baskets.SPACEX.baskets.listed, {}, now);
  assert.equal(none.price, null);
  assert.equal(none.degraded, true);
});

test("a stale issuer is dropped and asOf is the oldest issuer used", () => {
  const stale = copy();
  stale["spacex-ondo-tokenized-stock"].last_updated_at = now - 901; // maxAgeS is 900
  stale["spacex-xstocks"].last_updated_at = now - 600;
  const index = computeBasket(baskets.SPACEX.baskets.listed, stale, now);
  const ondo = index.issuers.find((i) => i.id === "spacex-ondo-tokenized-stock")!;
  assert.equal(ondo.used, false);
  assert.match(ondo.reason!, /stale/);
  assert.equal(index.asOf, now - 600);
});

test("units scale an issuer's token to one share", () => {
  const basket = { label: "t", weightCap: 1, quorum: 1, maxAgeS: 60, issuers: [{ id: "a", issuer: "A", unit: 0.25 }] };
  const index = computeBasket(basket, { a: { usd: 400, usd_24h_vol: 1, last_updated_at: now } }, now);
  assert.equal(index.price, 100);
});

test("one issuer cannot carry the index past its weight cap", () => {
  // 99% of the volume sits on the high print; capped at 30% it is not the median.
  const basket = { label: "t", weightCap: 0.3, quorum: 1, maxAgeS: 60, issuers: ["a", "b", "c", "d"].map((id) => ({ id, issuer: id, unit: 1 })) };
  const quote = (usd: number, vol: number) => ({ usd, usd_24h_vol: vol, last_updated_at: now });
  const index = computeBasket(basket, { a: quote(100, 1), b: quote(100.2, 1), c: quote(100.4, 1), d: quote(100.8, 9_900) }, now);
  assert.ok(index.price! < 100.8, `${index.price}`);
  assert.ok(Math.abs(index.issuers.find((i) => i.id === "d")!.weight - 0.3) < 1e-9);
  const uncapped = computeBasket({ ...basket, weightCap: 1 }, { a: quote(100, 1), b: quote(100.2, 1), c: quote(100.4, 1), d: quote(100.8, 9_900) }, now);
  assert.equal(uncapped.price, 100.8);
});

test("confidence is the furthest issuer from the index, never capped", () => {
  // The sample wrappers span $650 to $935 around an index of $720: $215 away, far above the program's 1% limit.
  const openai = computeCompany(baskets.OPENAI, sample, now);
  assert.equal(openai.degraded, false);
  assert.equal(openai.price, 720);
  assert.equal(openai.confidence, 215);
  assert.ok(openai.confidence > openai.spread); // half the range is 142.5
  assert.ok(Math.abs(openai.confidencePct! - 29.861) < 1e-3);
  assert.equal(openai.confidenceBasis, "max deviation");
  assert.equal(openai.sources, 5);
  assert.equal(openai.tradable, false);
  assert.equal(openai.pauseReason, "Issuers disagree by 29.9% (limit 1.0%)");
  // A tight basket: $150.00 against issuers from $149.86 to $150.12.
  const spacex = computeCompany(baskets.SPACEX, sample, now);
  assert.ok(Math.abs(spacex.confidence - 0.14) < 1e-9, `${spacex.confidence}`);
  assert.equal(spacex.sources, 6);
  assert.equal(spacex.tradable, true);
  assert.equal(spacex.pauseReason, null);
});

test("with two issuers the index can sit on one of them, a full range from the other", () => {
  const basket = { label: "t", weightCap: 1, quorum: 1, maxAgeS: 60, issuers: ["a", "b"].map((id) => ({ id, issuer: id, unit: 1 })) };
  const quote = (usd: number, vol: number) => ({ usd, usd_24h_vol: vol, last_updated_at: now });
  const index = computeBasket(basket, { a: quote(100, 9), b: quote(102, 1) }, now);
  assert.equal(index.price, 100);
  assert.equal(index.spread, 1);
  assert.equal(index.confidence, 2);
  assert.equal(index.confidenceBasis, "max deviation");
  // Two issuers that agree measure a confidence of zero; that is not the single-source case.
  assert.equal(computeBasket(basket, { a: quote(100, 9), b: quote(100, 1) }, now).confidence, 0);
});

test("one issuer is a 0.5% policy haircut, and the 1% limit is inclusive", () => {
  const anthropic = computeCompany(baskets.ANTHROPIC, sample, now);
  assert.equal(anthropic.sources, 1);
  assert.equal(anthropic.confidenceBasis, "single-source floor");
  assert.ok(Math.abs(anthropic.confidence - 0.35) < 1e-12, `${anthropic.confidence}`);
  assert.equal(anthropic.confidencePct, 0.5);
  assert.equal(anthropic.tradable, true);
  const pair: Company = { symbol: "T-PERP", name: "T", index: "listed", baskets: { listed: {
    label: "t", weightCap: 1, quorum: 2, maxAgeS: 60, issuers: ["a", "b"].map((id) => ({ id, issuer: id, unit: 1 })) } } };
  const quotes = (other: number) => ({ a: { usd: 100, usd_24h_vol: 9, last_updated_at: now }, b: { usd: other, usd_24h_vol: 1, last_updated_at: now } });
  assert.equal(computeCompany(pair, quotes(101), now).tradable, true);
  const over = computeCompany(pair, quotes(101.04), now);
  assert.equal(over.tradable, false);
  assert.equal(over.pauseReason, "Issuers disagree by 1.04% (limit 1.0%)");
});

test("a degraded index is not tradable and says why", () => {
  const thin = copy();
  for (const id of ["spacex-xstocks", "spacex-bstocks-tokenized-stock", "spacex-ondo-tokenized-stock"]) delete thin[id];
  const short = computeCompany(baskets.SPACEX, thin, now);
  assert.equal(short.tradable, false);
  assert.equal(short.pauseReason, "Index degraded (quorum: 3 of 4 issuers)");
  const none = computeCompany(baskets.SPACEX, {}, now);
  assert.equal(none.confidence, 0);
  assert.equal(none.confidencePct, null);
  assert.equal(none.sources, 0);
  assert.equal(none.tradable, false);
  assert.equal(none.pauseReason, "Index degraded (quorum: 0 of 4 issuers)");
});

test("a company reports the listed against locked discount", () => {
  const anthropic = computeCompany(baskets.ANTHROPIC, sample, now);
  assert.equal(anthropic.degraded, false);
  assert.ok(Math.abs(anthropic.price! - 70) < 1e-9, `${anthropic.price}`); // before conversion, still all locked
  assert.ok(anthropic.lockedDiscountPct! < -25 && anthropic.lockedDiscountPct! > -35, `${anthropic.lockedDiscountPct}`);
  const spacex = computeCompany(baskets.SPACEX, sample, now);
  assert.equal(spacex.price, spacex.baskets.listed.price);
});

test("an issuer with a future timestamp cannot extend freshness", () => {
  const quotes = copy();
  quotes["spacex-xstocks"].last_updated_at = now + 600;
  const index = computeBasket(baskets.SPACEX.baskets.listed, quotes, now);
  assert.equal(index.issuers.find((i) => i.id === "spacex-xstocks")!.reason, "future timestamp");
});
