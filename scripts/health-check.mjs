#!/usr/bin/env node
/**
 * Read-only production health check: exits 1 and prints one line per problem.
 * Run it from cron / an uptime monitor every minute. Covers the outage modes
 * seen on devnet: signer wallets out of SOL, stale oracle snapshots, a stalled
 * market maker, keeper commits that stopped landing, and for v2 a keeper that
 * is down or unhealthy, a fee payer running out or draining, and checkpoints
 * that stopped.
 *
 * It prints every problem on every run. An alert goes out when the set of
 * problems changes, again every ALERT_REPEAT_S while it lasts, and once when
 * everything passes again; with no webhook set it only prints.
 *
 *   ALERT_WEBHOOK      optional; alerts are POSTed as plain text (an ntfy topic URL works as is)
 *   ALERT_WEBHOOK_URL  optional; alerts are POSTed as {"content": "..."} (Slack/Discord style)
 *   ALERT_REPEAT_S     seconds between reminders of an unchanged set of problems (default 21600)
 *   STATE_PATH         what the last run alerted on and an hour of payer readings
 *                      (default $STATE_DIRECTORY/state.json, as systemd's StateDirectory sets it,
 *                      else /var/lib/equinox-health/state.json); unwritable, every failing run alerts
 *
 * v2 (always checked):
 *   KEEPER_V2_STATUS_URL  keeper status (default http://127.0.0.1:8791/status)
 *   EQV2_ER_RPC_URL       rollup RPC, read independently of the keeper (default https://devnet-as.magicblock.app)
 *   EQV2_CHECKPOINT       the Checkpoint account, the rollup's fee payer (default 33NLiHTTPVTvQcBqJNzM4MKDtzZ6fNUNFauiybkBxigS)
 *   MIN_PAYER_RUNWAY_DAYS payer balance over the keeper's last 24 h of checkpoint spend (default 3)
 *   MAX_CHECKPOINT_AGE_S  oldest finished checkpoint while users are due (default 50400: the 12 h cadence plus 2 h)
 *   The payer may fall by the keeper's daily checkpoint budget plus one cadence checkpoint in an
 *   hour and no more: anything faster is not the keeper's spending (withdrawal requests charge
 *   the payer directly).
 *
 * v1 (V1_CHECKS=0 skips this section):
 *   MM_STATUS_URL      market-maker status (default https://api.ansht.in/v1/mm/status)
 *   SOLANA_RPC_URL     read RPC (default devnet)
 *   SKIP_MARKETS       comma-separated symbols to ignore (a market known to be unpriced)
 *   MIN_SOL_KEEPER / MIN_SOL_BOT / MAX_ORACLE_AGE_S (reporter markets, post every ~4 s) / MAX_PYTH_AGE_S (Pyth markets refresh every ~30 s, and on demand before orders) / MAX_TICK_AGE_S / MAX_COMMIT_AGE_S (keeper cycle every 6 h)
 *   MAX_SOURCE_AGE_S (index markets: the index's own asOf) / MAX_LANDED_AGE_S (last price post seen on chain)
 */
import fs from "node:fs";
import path from "node:path";

const OFFSET_PUBLISH_TIMESTAMP = 69; // oracle snapshot layout (programs/equinox/src/oracle_snapshot.rs)
const OFFSET_CHECKPOINT_FINISHED_AT = 32; // i64, programs/equinox-v2 Checkpoint (clients/equinox-v2/src/accounts.ts)
const PAYER_WINDOW_S = 3600;

/** Pure: every failed check, as readable strings. `snapshots` maps symbol -> publish time (s) or null. */
export function evaluate({ nowMs, status, balances, snapshots }, limits) {
  const problems = [];
  if (!status?.running) return ["market maker status unreachable or not running"];
  const tickAge = (nowMs - status.lastTickAt) / 1000;
  if (!(tickAge <= limits.maxTickAgeS)) problems.push(`market maker last tick ${Math.round(tickAge)}s ago`);
  // The service's own view of what stopped landing (older builds have no `healthy`).
  if (status.healthy === false) for (const reason of status.healthReasons ?? []) problems.push(`market maker: ${reason}`);

  for (const [role, { address, sol }] of Object.entries(balances)) {
    const min = role === "keeper" ? limits.minSolKeeper : limits.minSolBot;
    if (!(sol >= min)) problems.push(`${role} wallet ${address} holds ${sol} SOL (min ${min})`);
  }

  for (const [symbol, market] of Object.entries(status.markets ?? {})) {
    if (limits.skip?.includes(symbol)) continue;
    // A Pyth market can legitimately be quiet while its session is closed; reporter markets never are.
    if (market.reporter || status.marketOpen) {
      const published = snapshots[symbol];
      const age = published == null ? Infinity : nowMs / 1000 - published;
      const max = market.reporter ? limits.maxOracleAgeS : limits.maxPythAgeS;
      if (!(age <= max)) problems.push(`${symbol} oracle snapshot ${Number.isFinite(age) ? `${Math.round(age)}s old` : "unreadable"}`);
    }
    const reporter = market.reporter;
    if (reporter?.source?.startsWith("Equinox Index")) {
      const sourceAge = reporter.sourceAsOf == null ? Infinity : nowMs / 1000 - reporter.sourceAsOf;
      if (!(sourceAge <= limits.maxSourceAgeS)) problems.push(`${symbol} price source ${Number.isFinite(sourceAge) ? `${Math.round(sourceAge)}s old` : "unreadable"}${reporter.stopped ? ` (${reporter.stopped})` : ""}`);
    }
    // Landed, not attempted: the snapshot on chain carried the post. Null right after a restart: unknown.
    if (reporter?.lastLandedAt != null && (nowMs - reporter.lastLandedAt) / 1000 > limits.maxLandedAgeS) problems.push(`${symbol} last landed price post ${Math.round((nowMs - reporter.lastLandedAt) / 1000)}s ago`);
    const lastCommit = market.keeper?.lastCommitLandedAt ?? market.keeper?.lastCommitAt; // null right after a fresh start: unknown, not failed
    if (lastCommit != null && (nowMs - lastCommit) / 1000 > limits.maxCommitAgeS) problems.push(`${symbol} last rollup commit ${Math.round((nowMs - lastCommit) / 60000)} min ago`);
  }
  return problems;
}

/** Why the v2 keeper calls itself unhealthy, from the fields of its status (`/status` or `/status/public`). */
export function keeperReasons(keeper) {
  const reasons = [];
  if (keeper.payer?.low) reasons.push(`fee payer low (${keeper.payer.lamports} lamports, a checkpoint needs ${keeper.payer.required})`);
  const ckpt = keeper.checkpoint;
  if (ckpt?.budgetBlocked && ckpt.withdrawalsWaiting > 0) reasons.push(`daily checkpoint budget spent with ${ckpt.withdrawalsWaiting} withdrawal(s) waiting`);
  if (keeper.keeperL1?.low) reasons.push(`Solana wallet ${keeper.keeperL1.address} low (${keeper.keeperL1.lamports} lamports)`);
  const markets = Object.entries(keeper.markets ?? {});
  const postAge = keeper.jobs?.postPrice?.ageSeconds;
  if ((markets.length > 0 || keeper.jobs?.postPrice) && !(postAge <= 30)) {
    const why = markets.filter(([, m]) => !m.posting && m.reason).map(([symbol, m]) => `${symbol}: ${m.reason}`);
    reasons.push(`no price post landed in the last 30 s${why.length ? ` (${why.join(", ")})` : ""}`);
  }
  return reasons.length ? reasons : ["reports unhealthy without a reason this check knows"];
}

/** The payer's fall from its highest reading of the last hour. `readings`: `{at, lamports}`, the current one included. */
export function payerFall(readings, nowS, windowS = PAYER_WINDOW_S) {
  const window = readings.filter((r) => r.at > nowS - windowS && r.at <= nowS);
  if (window.length < 2) return { fall: 0, overS: 0 };
  const current = window.reduce((a, b) => (b.at >= a.at ? b : a));
  const peak = window.reduce((a, b) => (b.lamports > a.lamports ? b : a));
  return { fall: peak.lamports - current.lamports, overS: current.at - peak.at };
}

/**
 * Pure: every failed v2 check. `keeper` is the keeper's status or null when
 * it did not answer; `chain` is `{lamports, finishedAt}` of the Checkpoint
 * account read from the rollup, or null; `readings` are the payer balances
 * of the last hour; `known` is what the keeper last said of its budget, for
 * the runs where it does not answer.
 */
export function evaluateV2({ nowS, keeper, chain, readings = [], known = {} }, limits) {
  const problems = [];
  if (!keeper) problems.push("v2 keeper status unreachable");
  else if (keeper.healthy === false) for (const reason of keeperReasons(keeper)) problems.push(`v2 keeper: ${reason}`);

  const runway = keeper?.payer?.runwayDays;
  if (runway != null && runway < limits.minPayerRunwayDays) problems.push(`v2 fee payer runway ${runway} days at the last 24 h of checkpoint spend (min ${limits.minPayerRunwayDays})`);

  if (!chain) problems.push("v2 checkpoint account unreadable on the rollup");
  const age = chain ? nowS - chain.finishedAt : keeper?.checkpoint?.ageSeconds;
  const due = keeper?.checkpoint?.usersDue;
  if (age > limits.maxCheckpointAgeS && (due === undefined || due > 0)) {
    problems.push(`v2 last checkpoint finished ${(age / 3600).toFixed(1)} h ago${due === undefined ? " (keeper unreachable: users due unknown)" : ` with ${due} user(s) due`} (max ${(limits.maxCheckpointAgeS / 3600).toFixed(1)} h)`);
  }

  const required = Number(keeper?.payer?.required ?? known.required ?? 16_000_000);
  if (chain && !keeper?.payer?.low && chain.lamports < required) problems.push(`v2 fee payer holds ${chain.lamports} lamports on the rollup, under the ${required} a checkpoint needs`);

  const budget = Number(keeper?.checkpoint?.dailyBudgetLamports ?? known.dailyBudgetLamports ?? limits.dailyBudgetLamports);
  const allowed = budget + Number(keeper?.checkpoint?.estimateLamports ?? known.estimateLamports ?? 0);
  const { fall, overS } = payerFall(readings, nowS);
  if (fall > allowed) problems.push(`v2 fee payer fell ${fall} lamports in ${Math.round(overS / 60)} min, more than the keeper's daily checkpoint budget allows (${allowed}): something else is charging it`);
  return problems;
}

/** A problem without its numbers, so "37s ago" and "97s ago" are the same problem. */
export const problemKey = (problem) => problem.replace(/\d+(\.\d+)?/g, "#");

/**
 * Pure: whether to alert. `previous` is the state the last run returned (or
 * null). Sends when the set of problems changes, every `repeatS` while it
 * stays, and once on recovery; returns the state to keep.
 */
export function alertDecision(previous, problems, now, repeatS) {
  const keys = [...new Set(problems.map(problemKey))].sort();
  const before = previous?.keys ?? [];
  if (keys.length === 0) {
    return before.length ? { send: "recovery", state: { keys, since: null, lastSentAt: now } } : { send: null, state: { keys, since: null, lastSentAt: previous?.lastSentAt ?? null } };
  }
  const since = before.length ? previous.since ?? now : now;
  const changed = keys.length !== before.length || keys.some((k, i) => k !== before[i]);
  if (changed) return { send: "changed", state: { keys, since, lastSentAt: now } };
  if (previous.lastSentAt == null || now - previous.lastSentAt >= repeatS) return { send: "reminder", state: { keys, since, lastSentAt: now } };
  return { send: null, state: { keys, since, lastSentAt: previous.lastSentAt } };
}

/**
 * Plain text to ALERT_WEBHOOK (ntfy and similar), {"content"} JSON to ALERT_WEBHOOK_URL; a failed alert is logged, not thrown.
 * Resolves false when a configured webhook did not take it, so the caller tries again on the next run.
 */
export async function sendAlerts(message, env, post = fetch) {
  const sends = [];
  if (env.ALERT_WEBHOOK) sends.push(post(env.ALERT_WEBHOOK, { method: "POST", headers: { "content-type": "text/plain; charset=utf-8", title: "Equinox health check" }, body: message, signal: AbortSignal.timeout(10_000) }));
  if (env.ALERT_WEBHOOK_URL) sends.push(post(env.ALERT_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: message }), signal: AbortSignal.timeout(10_000) }));
  let delivered = true;
  for (const result of await Promise.allSettled(sends)) {
    const failure = result.status === "rejected" ? result.reason?.message ?? result.reason : result.value?.ok === false ? `HTTP ${result.value.status}` : null;
    if (failure === null) continue;
    delivered = false;
    console.error(`alert not sent: ${failure}`);
  }
  return delivered;
}

export function loadState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    return state && typeof state === "object" && !Array.isArray(state) ? state : {};
  } catch {
    return {}; // first run, or unreadable: this run alerts as if nothing had been sent
  }
}

/** Temporary file then rename, so a run killed halfway leaves the old state. A failure is logged, not thrown. */
export function saveState(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state));
    fs.renameSync(`${file}.tmp`, file);
    return true;
  } catch (error) {
    console.error(`state not saved to ${file}: ${error.message}`);
    return false;
  }
}

async function rpc(url, method, params) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  const body = await response.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function v1Problems(env) {
  const limits = {
    minSolKeeper: Number(env.MIN_SOL_KEEPER ?? 1), minSolBot: Number(env.MIN_SOL_BOT ?? 0.1),
    skip: (env.SKIP_MARKETS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    maxOracleAgeS: Number(env.MAX_ORACLE_AGE_S ?? 30), maxPythAgeS: Number(env.MAX_PYTH_AGE_S ?? 120), maxTickAgeS: Number(env.MAX_TICK_AGE_S ?? 30), maxCommitAgeS: Number(env.MAX_COMMIT_AGE_S ?? 25200),
    maxSourceAgeS: Number(env.MAX_SOURCE_AGE_S ?? 900), maxLandedAgeS: Number(env.MAX_LANDED_AGE_S ?? 120),
  };
  const rpcUrl = env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
  const deployment = JSON.parse(fs.readFileSync(new URL("../config/equinox-deployment.json", import.meta.url), "utf8"));
  let status = null;
  try { status = await (await fetch(env.MM_STATUS_URL ?? "https://api.ansht.in/v1/mm/status", { signal: AbortSignal.timeout(10_000) })).json(); } catch { /* reported by evaluate */ }

  const balances = {}, snapshots = {};
  if (status?.running) {
    const keeper = Object.values(status.markets ?? {}).find((m) => m.keeper?.key)?.keeper.key;
    for (const [role, address] of Object.entries({ keeper, maker: status.maker, taker: status.taker })) {
      if (address) balances[role] = { address, sol: (await rpc(rpcUrl, "getBalance", [address, { commitment: "confirmed" }])).value / 1e9 };
    }
    for (const { symbol, oracleSnapshot } of deployment.markets ?? []) {
      const info = await rpc(rpcUrl, "getAccountInfo", [oracleSnapshot, { encoding: "base64", commitment: "confirmed" }]).catch(() => null);
      const data = info?.value && Buffer.from(info.value.data[0], "base64");
      snapshots[symbol] = data && data.length >= OFFSET_PUBLISH_TIMESTAMP + 8 ? Number(data.readBigUInt64LE(OFFSET_PUBLISH_TIMESTAMP)) : null;
    }
  }
  return evaluate({ nowMs: Date.now(), status, balances, snapshots }, limits);
}

/** The v2 problems, and the state to keep for the next run: an hour of payer readings and the keeper's last budget. */
async function v2Problems(env, state, nowS) {
  const limits = {
    minPayerRunwayDays: Number(env.MIN_PAYER_RUNWAY_DAYS ?? 3), maxCheckpointAgeS: Number(env.MAX_CHECKPOINT_AGE_S ?? 50400),
    dailyBudgetLamports: Number(env.CHECKPOINT_DAILY_BUDGET_LAMPORTS ?? 60_000_000),
  };
  let keeper = null;
  try {
    // The keeper answers 503 with the same body when it is unhealthy.
    const body = await (await fetch(env.KEEPER_V2_STATUS_URL ?? "http://127.0.0.1:8791/status", { signal: AbortSignal.timeout(10_000) })).json();
    if (body && typeof body.healthy === "boolean") keeper = body;
  } catch { /* reported by evaluateV2 */ }

  let chain = null;
  try {
    const account = env.EQV2_CHECKPOINT ?? "33NLiHTTPVTvQcBqJNzM4MKDtzZ6fNUNFauiybkBxigS";
    const info = await rpc(env.EQV2_ER_RPC_URL ?? "https://devnet-as.magicblock.app", "getAccountInfo", [account, { encoding: "base64" }]);
    const data = info?.value && Buffer.from(info.value.data[0], "base64");
    if (data && data.length >= OFFSET_CHECKPOINT_FINISHED_AT + 8 && data.subarray(0, 8).toString() === "EQ2CKPT_") {
      chain = { lamports: Number(info.value.lamports), finishedAt: Number(data.readBigInt64LE(OFFSET_CHECKPOINT_FINISHED_AT)) };
    }
  } catch { /* reported by evaluateV2 */ }

  const lamports = chain?.lamports ?? (keeper?.payer ? Number(keeper.payer.lamports) : null);
  const readings = [...(Array.isArray(state.payer) ? state.payer : []).filter((r) => r.at > nowS - PAYER_WINDOW_S), ...(lamports === null ? [] : [{ at: nowS, lamports }])];
  const known = keeper
    ? { required: keeper.payer?.required, estimateLamports: keeper.checkpoint?.estimateLamports, dailyBudgetLamports: keeper.checkpoint?.dailyBudgetLamports }
    : state.keeper ?? {};
  return { problems: evaluateV2({ nowS, keeper, chain, readings, known }, limits), keep: { payer: readings, keeper: known } };
}

async function main() {
  const env = process.env;
  const nowS = Math.floor(Date.now() / 1000);
  const statePath = env.STATE_PATH ?? path.join(env.STATE_DIRECTORY ?? "/var/lib/equinox-health", "state.json");
  const state = loadState(statePath);
  const v2 = await v2Problems(env, state, nowS);
  const problems = [...(env.V1_CHECKS === "0" ? [] : await v1Problems(env)), ...v2.problems];

  const decision = alertDecision(state.alert ?? null, problems, nowS, Number(env.ALERT_REPEAT_S ?? 21600));
  const failed = `Equinox health check failed:\n${problems.map((p) => `- ${p}`).join("\n")}`;
  if (problems.length) console.error(failed);
  else console.log("ok");
  let alert = decision.state;
  if (decision.send) {
    const since = decision.state.since ? ` (failing since ${new Date(decision.state.since * 1000).toISOString()})` : "";
    const message = decision.send === "recovery" ? "Equinox health check recovered: every check passes." : decision.send === "reminder" ? `${failed}\nUnchanged${since}.` : failed;
    // Not delivered: forget that it was sent, so the next run tries again.
    if (!(await sendAlerts(message, env))) alert = { ...decision.state, keys: state.alert?.keys ?? [], lastSentAt: state.alert?.lastSentAt ?? null };
  }
  saveState(statePath, { alert, ...v2.keep });
  if (problems.length) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
