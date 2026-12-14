/** evaluate() flags every outage mode seen on devnet, and stays quiet when healthy. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { alertDecision, evaluate, evaluateV2, keeperReasons, loadState, payerFall, problemKey, saveState, sendAlerts } from "./health-check.mjs";

const limits = { minSolKeeper: 1, minSolBot: 0.1, maxOracleAgeS: 30, maxPythAgeS: 120, maxTickAgeS: 30, maxCommitAgeS: 25200, maxSourceAgeS: 900, maxLandedAgeS: 120, skip: [] };
const now = 1_800_000_000_000;
const healthy = () => ({
  nowMs: now,
  status: { running: true, healthy: true, healthReasons: [], lastTickAt: now - 1000, marketOpen: true, markets: {
    "A-PERP": { reporter: { source: "PreStocks A", sourceAsOf: null, lastLandedAt: now - 3_000 }, keeper: { lastCommitAt: now - 60_000 } },
    "S-PERP": { reporter: { source: "Equinox Index S (http://127.0.0.1:8787)", sourceAsOf: now / 1000 - 120, stopped: null, lastLandedAt: now - 3_000 }, keeper: { lastCommitLandedAt: now - 5 * 3600_000 } },
  } },
  balances: { keeper: { address: "K", sol: 5 }, maker: { address: "M", sol: 1 }, taker: { address: "T", sol: 1 } },
  snapshots: { "A-PERP": now / 1000 - 4, "S-PERP": now / 1000 - 3 },
});

test("healthy system has no problems", () => assert.deepEqual(evaluate(healthy(), limits), []));

test("each failure mode is reported", () => {
  const cases = {
    "not running": (h) => { h.status.running = false; },
    "last tick": (h) => { h.status.lastTickAt = now - 120_000; },
    "keeper wallet": (h) => { h.balances.keeper.sol = 0.000654; },
    "maker wallet": (h) => { h.balances.maker.sol = 0.01; },
    "oracle snapshot 117": (h) => { h.snapshots["A-PERP"] = now / 1000 - 117 * 3600; },
    "unreadable": (h) => { h.snapshots["A-PERP"] = null; },
    "rollup commit": (h) => { h.status.markets["A-PERP"].keeper.lastCommitAt = now - 9 * 24 * 3600_000; },
  };
  for (const [expected, mutate] of Object.entries(cases)) {
    const h = healthy(); mutate(h);
    assert.ok(evaluate(h, limits).some((p) => p.includes(expected.split(" ")[0] === "oracle" ? "oracle snapshot" : expected.split(" ")[0])), expected);
  }
});

test("index markets: a stale or stopped source, posts that stopped landing, the service's own reasons", () => {
  const cases = {
    "price source 1000s old": (h) => { h.status.markets["S-PERP"].reporter.sourceAsOf = now / 1000 - 1000; },
    "price source unreadable (index unreachable": (h) => { Object.assign(h.status.markets["S-PERP"].reporter, { sourceAsOf: null, stopped: "index unreachable: timeout" }); },
    "S-PERP last landed price post 300s ago": (h) => { h.status.markets["S-PERP"].reporter.lastLandedAt = now - 300_000; },
    "market maker: SPACEX-PERP: no price post has landed since start": (h) => { Object.assign(h.status, { healthy: false, healthReasons: ["SPACEX-PERP: no price post has landed since start"] }); },
    // The keeper cycle is 6 h and the limit 7 h: 8 h without a landed commit is a problem, 5 h is not.
    "S-PERP last rollup commit 480 min": (h) => { h.status.markets["S-PERP"].keeper.lastCommitLandedAt = now - 8 * 3600_000; },
  };
  for (const [expected, mutate] of Object.entries(cases)) {
    const h = healthy(); mutate(h);
    const problems = evaluate(h, limits);
    assert.ok(problems.some((p) => p.includes(expected)), `${expected}: ${problems.join(" | ")}`);
  }
  // A PreStocks market has no source age to check, and a null landing time (fresh restart) is unknown.
  const h = healthy();
  h.status.markets["S-PERP"].reporter.lastLandedAt = null;
  assert.deepEqual(evaluate(h, limits), []);
});

test("a Pyth market is only checked while its session is open; reporter markets always", () => {
  const h = healthy();
  h.status.marketOpen = false;
  h.status.markets["T-PERP"] = { keeper: {} }; // Pyth-priced, no reporter
  h.snapshots["T-PERP"] = 1;
  assert.deepEqual(evaluate(h, limits), []);
  h.snapshots["A-PERP"] = 1; // reporter market, stale
  assert.equal(evaluate(h, limits).length, 1);
  h.snapshots["A-PERP"] = now / 1000 - 4;
  // Pyth markets tolerate their ~30 s refresh cadence but not minutes of silence.
  const p = healthy();
  p.status.markets = { "T-PERP": { keeper: {} } };
  p.snapshots = { "T-PERP": now / 1000 - 60 };
  assert.deepEqual(evaluate(p, limits), []);
  p.snapshots["T-PERP"] = now / 1000 - 300;
  assert.equal(evaluate(p, limits).length, 1);
});

test("a null last commit (fresh restart) is unknown, and skipped markets are ignored", () => {
  const h = healthy();
  h.status.markets["A-PERP"].keeper.lastCommitAt = null;
  assert.deepEqual(evaluate(h, limits), []);
  h.snapshots["A-PERP"] = null;
  assert.deepEqual(evaluate(h, { ...limits, skip: ["A-PERP"] }), []);
});

test("alerts go out as plain text and as JSON, and a dead webhook does not throw", async () => {
  const posts = [];
  const post = async (url, init) => { posts.push({ url, type: init.headers["content-type"], body: init.body }); if (url.includes("dead")) throw new Error("ECONNREFUSED"); };
  await sendAlerts("Equinox health check failed:\n- x", { ALERT_WEBHOOK: "https://ntfy.sh/topic", ALERT_WEBHOOK_URL: "https://dead.example/hook" }, post);
  assert.deepEqual(posts.map((p) => [p.url, p.type.split(";")[0]]), [["https://ntfy.sh/topic", "text/plain"], ["https://dead.example/hook", "application/json"]]);
  assert.equal(posts[0].body, "Equinox health check failed:\n- x");
  assert.equal(JSON.parse(posts[1].body).content, "Equinox health check failed:\n- x");
  posts.length = 0;
  await sendAlerts("m", {}, post);
  assert.equal(posts.length, 0);
});

// ---- v2 ----------------------------------------------------------------

const nowS = 1_800_000_000;
const v2Limits = { minPayerRunwayDays: 3, maxCheckpointAgeS: 50_400, dailyBudgetLamports: 60_000_000 };
/** The keeper's status as `GET /status/public` gives it on a quiet day. */
const keeperOk = () => ({
  healthy: true,
  jobs: { postPrice: { ageSeconds: 1, landed: 900, failed: 0, lastSignature: "sig" } },
  checkpoint: { finishedAt: nowS - 3_600, ageSeconds: 3_600, cadenceSeconds: 43_200, minGapSeconds: 300, usersDue: 8, estimateLamports: 14_000_000, spent24hLamports: 28_000_000, dailyBudgetLamports: 60_000_000, budgetBlocked: false, withdrawalsWaiting: 0 },
  payer: { lamports: "493265600", required: "16000000", low: false, runwayDays: 17.62 },
  keeperL1: { address: "CT7Kew8v", lamports: 100_000_000, low: false },
  markets: { ANTHROPIC: { posting: true, reason: null }, OPENAI: { posting: false, reason: "confidence above 1%" } },
});
const v2Healthy = () => ({ nowS, keeper: keeperOk(), chain: { lamports: 493_265_600, finishedAt: nowS - 3_600 }, readings: [{ at: nowS - 60, lamports: 493_265_600 }, { at: nowS, lamports: 493_265_600 }] });

test("v2: a healthy keeper, payer and checkpoint have no problems", () => assert.deepEqual(evaluateV2(v2Healthy(), v2Limits), []));

test("v2: an unreachable keeper is reported, and the rollup is still checked without it", () => {
  const h = v2Healthy();
  h.keeper = null;
  assert.deepEqual(evaluateV2(h, v2Limits), ["v2 keeper status unreachable"]);
  // 15 h since the last checkpoint: with no keeper to say whether anyone is due, the age alone is reported.
  h.chain.finishedAt = nowS - 54_000;
  assert.deepEqual(evaluateV2(h, v2Limits), ["v2 keeper status unreachable", "v2 last checkpoint finished 15.0 h ago (keeper unreachable: users due unknown) (max 14.0 h)"]);
  // The payer is measured against what the keeper last said a checkpoint needs.
  h.chain = { lamports: 15_999_999, finishedAt: nowS - 60 };
  assert.ok(evaluateV2({ ...h, known: { required: "16000000" } }, v2Limits).includes("v2 fee payer holds 15999999 lamports on the rollup, under the 16000000 a checkpoint needs"));
  h.chain = null;
  assert.deepEqual(evaluateV2(h, v2Limits), ["v2 keeper status unreachable", "v2 checkpoint account unreadable on the rollup"]);
});

test("v2: an unhealthy keeper is reported with each of its reasons", () => {
  const cases = {
    "v2 keeper: fee payer low (9000000 lamports, a checkpoint needs 16000000)": (k) => { k.payer = { lamports: "9000000", required: "16000000", low: true, runwayDays: null }; },
    "v2 keeper: daily checkpoint budget spent with 2 withdrawal(s) waiting": (k) => { Object.assign(k.checkpoint, { budgetBlocked: true, withdrawalsWaiting: 2 }); },
    "v2 keeper: Solana wallet CT7Kew8v low (19000000 lamports)": (k) => { k.keeperL1 = { address: "CT7Kew8v", lamports: 19_000_000, low: true }; },
    "v2 keeper: no price post landed in the last 30 s (OPENAI: confidence above 1%)": (k) => { k.jobs.postPrice.ageSeconds = 45; },
    "v2 keeper: reports unhealthy without a reason this check knows": () => {},
  };
  for (const [expected, mutate] of Object.entries(cases)) {
    const h = v2Healthy();
    h.chain.lamports = 9_000_000; // not reported a second time when the keeper already says the payer is low
    h.keeper.healthy = false;
    mutate(h.keeper);
    const problems = evaluateV2(h, v2Limits);
    assert.ok(problems.includes(expected), `${expected}: ${problems.join(" | ")}`);
    if (h.keeper.payer.low) assert.equal(problems.length, 1);
  }
  // A blocked budget with nobody waiting, and a market the keeper refuses to post, are not failures.
  const quiet = v2Healthy();
  quiet.keeper.checkpoint.budgetBlocked = true;
  assert.deepEqual(evaluateV2(quiet, v2Limits), []);
  assert.deepEqual(keeperReasons({ healthy: false, jobs: {}, markets: { A: { posting: false, reason: "dry run" } } }), ["no price post landed in the last 30 s (A: dry run)"]);
});

test("v2: payer runway under the minimum, and a checkpoint too old while users are due", () => {
  const short = v2Healthy();
  short.keeper.payer.runwayDays = 2.1;
  assert.deepEqual(evaluateV2(short, v2Limits), ["v2 fee payer runway 2.1 days at the last 24 h of checkpoint spend (min 3)"]);
  short.keeper.payer.runwayDays = null; // no checkpoint in 24 h: nothing to divide by
  assert.deepEqual(evaluateV2(short, v2Limits), []);

  const old = v2Healthy();
  old.chain.finishedAt = nowS - 50_401;
  assert.deepEqual(evaluateV2(old, v2Limits), ["v2 last checkpoint finished 14.0 h ago with 8 user(s) due (max 14.0 h)"]);
  old.chain.finishedAt = nowS - 50_400;
  assert.deepEqual(evaluateV2(old, v2Limits), []);
  // Nobody due: an old checkpoint is what a quiet exchange looks like.
  old.chain.finishedAt = nowS - 500_000;
  old.keeper.checkpoint.usersDue = 0;
  assert.deepEqual(evaluateV2(old, v2Limits), []);
  // Without the rollup read, the keeper's own age is used.
  const blind = v2Healthy();
  blind.chain = null;
  blind.keeper.checkpoint.ageSeconds = 60_000;
  assert.deepEqual(evaluateV2(blind, v2Limits), ["v2 checkpoint account unreadable on the rollup", "v2 last checkpoint finished 16.7 h ago with 8 user(s) due (max 14.0 h)"]);
});

test("v2: the payer may fall by the daily budget plus one checkpoint in an hour, and no faster", () => {
  const at = (minutesAgo, lamports) => ({ at: nowS - minutesAgo * 60, lamports });
  // A top-up 50 minutes ago, then a fall of exactly 74,000,000: allowed.
  const h = v2Healthy();
  h.readings = [at(59, 300_000_000), at(50, 567_265_600), at(1, 500_000_000), at(0, 493_265_600)];
  assert.deepEqual(payerFall(h.readings, nowS), { fall: 74_000_000, overS: 3_000 });
  assert.deepEqual(evaluateV2(h, v2Limits), []);
  h.readings[1].lamports += 1;
  assert.deepEqual(evaluateV2(h, v2Limits), ["v2 fee payer fell 74000001 lamports in 50 min, more than the keeper's daily checkpoint budget allows (74000000): something else is charging it"]);
  // Readings older than an hour are not compared, a rise is not a fall, and one reading is no trend.
  assert.deepEqual(payerFall([at(61, 900_000_000), at(0, 100_000_000)], nowS), { fall: 0, overS: 0 });
  assert.deepEqual(payerFall([at(30, 100_000_000), at(0, 600_000_000)], nowS), { fall: 0, overS: 0 });
  assert.deepEqual(payerFall([], nowS), { fall: 0, overS: 0 });
  // With the keeper down, the budget it last reported (or the default) still bounds the fall.
  const down = { nowS, keeper: null, chain: { lamports: 400_000_000, finishedAt: nowS - 60 }, readings: [at(30, 465_000_000), at(0, 400_000_000)] };
  assert.equal(evaluateV2(down, v2Limits).length, 2);
  assert.equal(evaluateV2({ ...down, known: { dailyBudgetLamports: 60_000_000, estimateLamports: 14_000_000 } }, v2Limits).length, 1);
});

test("alerts: sent when the problems change, on each repeat interval, and once on recovery", () => {
  const repeat = 21_600;
  const first = alertDecision(null, ["v2 keeper status unreachable"], 1_000, repeat);
  assert.deepEqual(first, { send: "changed", state: { keys: ["v# keeper status unreachable"], since: 1_000, lastSentAt: 1_000 } });
  // The same problems a minute later, and just before the repeat: silent.
  assert.equal(alertDecision(first.state, ["v2 keeper status unreachable"], 1_060, repeat).send, null);
  assert.equal(alertDecision(first.state, ["v2 keeper status unreachable"], 1_000 + repeat - 1, repeat).send, null);
  const reminder = alertDecision(first.state, ["v2 keeper status unreachable"], 1_000 + repeat, repeat);
  assert.deepEqual(reminder, { send: "reminder", state: { keys: first.state.keys, since: 1_000, lastSentAt: 1_000 + repeat } });
  // A second problem, or one going away while another stays, is a change.
  const more = alertDecision(first.state, ["v2 keeper status unreachable", "v2 checkpoint account unreadable on the rollup"], 1_120, repeat);
  assert.equal(more.send, "changed");
  assert.equal(more.state.since, 1_000);
  assert.equal(alertDecision(more.state, ["v2 checkpoint account unreadable on the rollup"], 1_180, repeat).send, "changed");
  // Recovery is said once, and a later failure starts over.
  const recovered = alertDecision(more.state, [], 1_240, repeat);
  assert.deepEqual(recovered, { send: "recovery", state: { keys: [], since: null, lastSentAt: 1_240 } });
  assert.equal(alertDecision(recovered.state, [], 1_300, repeat).send, null);
  assert.equal(alertDecision(null, [], 1_300, repeat).send, null);
  assert.deepEqual(alertDecision(recovered.state, ["x"], 1_360, repeat), { send: "changed", state: { keys: ["x"], since: 1_360, lastSentAt: 1_360 } });
});

test("alerts: the same problem with different numbers is the same problem", () => {
  assert.equal(problemKey("TSLA-PERP oracle snapshot 37s old"), problemKey("TSLA-PERP oracle snapshot 4117s old"));
  assert.equal(problemKey("v2 fee payer runway 2.1 days"), problemKey("v2 fee payer runway 1.75 days"));
  const first = alertDecision(null, ["market maker last tick 45s ago", "TSLA-PERP oracle snapshot 37s old"], 1_000, 21_600);
  assert.equal(alertDecision(first.state, ["TSLA-PERP oracle snapshot 97s old", "market maker last tick 105s ago"], 1_060, 21_600).send, null);
  assert.equal(alertDecision(first.state, ["TSLA-PERP oracle snapshot unreadable"], 1_060, 21_600).send, "changed");
});

test("alerts: delivery is reported, and no webhook means print only", async () => {
  assert.equal(await sendAlerts("m", {}, async () => { throw new Error("unused"); }), true);
  assert.equal(await sendAlerts("m", { ALERT_WEBHOOK: "https://ntfy.sh/topic" }, async () => ({ ok: true, status: 200 })), true);
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await sendAlerts("m", { ALERT_WEBHOOK: "https://ntfy.sh/topic" }, async () => ({ ok: false, status: 429 })), false);
    assert.equal(await sendAlerts("m", { ALERT_WEBHOOK: "https://dead.example" }, async () => { throw new Error("ECONNREFUSED"); }), false);
  } finally {
    console.error = quiet;
  }
});

test("state: kept across runs, replaced whole, and a missing or broken file starts empty", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eq-health-"));
  const file = path.join(dir, "nested", "state.json");
  assert.deepEqual(loadState(file), {});
  assert.equal(saveState(file, { alert: { keys: ["x"], since: 1, lastSentAt: 1 }, payer: [{ at: 1, lamports: 2 }] }), true);
  assert.deepEqual(loadState(file), { alert: { keys: ["x"], since: 1, lastSentAt: 1 }, payer: [{ at: 1, lamports: 2 }] });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["state.json"]);
  fs.writeFileSync(file, "[not json");
  assert.deepEqual(loadState(file), {});
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(saveState(path.join(file, "under-a-file", "state.json"), {}), false);
  } finally {
    console.error = quiet;
  }
});
