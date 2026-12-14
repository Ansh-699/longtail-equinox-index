import { readFileSync } from "node:fs";
import { address, type Address } from "@solana/kit";
import { describe, expect, it } from "vitest";

import * as v2 from "../../../clients/equinox-v2/src/index.ts";
import {
  checkpointDecision,
  checkpointEstimate,
  checkpointLimit,
  checkpointUsers,
  confidenceLimitBps,
  frozenAccounts,
  fundingDue,
  health,
  liquidationCandidates,
  makersToConsume,
  nextPost,
  openMarkets,
  payable,
  payoutBackoffSeconds,
  payoutDecision,
  retryWithoutLp,
  type CheckpointPolicy,
} from "./decide.ts";

const fixture = JSON.parse(readFileSync(new URL("../../../clients/equinox-v2/fixtures/v2.json", import.meta.url), "utf8"));
const sample = (name: string) => new Uint8Array(Buffer.from(fixture.samples[name].hex, "hex"));
const A = address("7v54NWdBtkjuAFJrLGsS2SXnuk8nKam81mZJeeYxVFi9");
const B = address("mBKqcnGotbsSb5vNrdyhzZ5EhqZdids9QYiTRckvi7v");
const C = address("FB6f3Bktmk3mTZc1YHHcAsJFPomYvNmGePcgRvom1h3E");

const emptyPosition = (): v2.Position => ({
  market: v2.NO_MARKET, flags: 0, bookEpoch: 0, openOrders: 0, base: 0n, entry: 0n, reservedMargin: 0n, fundingIndex: 0n, ckptSeen: 0n, openLots: 0n,
});

function user(owner: Address, collateral: bigint, positions: Partial<v2.Position>[] = [], extra: Partial<v2.UserAccount> = {}): v2.UserAccount {
  const slots = Array.from({ length: v2.MAX_POSITIONS }, (_, i) => ({ ...emptyPosition(), ...(positions[i] ?? {}) }));
  return {
    owner, collateral, creditedDeposits: 0n, withdrawDebitedTotal: 0n, ckptId: 0n, ckptLimit: 0n, ckptDeposits: 0n,
    lpShares: 0n, lpRedeemShares: 0n, lpRedeemAt: 0n, flags: 0, positions: slots, ...extra,
  };
}

function board(price: bigint, publishTime: number, extra: Partial<v2.PriceSlot> = {}): v2.PriceBoard {
  const slot: v2.PriceSlot = {
    price, confidence: 0n, publishTime: BigInt(publishTime), sequence: 1n, initialMarginBps: 1000, maintenanceMarginBps: 500,
    maxLeverage: 10, mode: 0, bookEpoch: 0, fundingIndex: 0n, ...extra,
  };
  return { slots: Array.from({ length: v2.MAX_MARKETS }, () => ({ ...slot })) };
}

const exchange = (marketCount: number, closedMarkets = 0n) => ({ ...v2.decodeExchange(sample("exchange")), marketCount, closedMarkets });

describe("health mirrors risk.rs", () => {
  it("matches hand-computed numbers for the fixture's liquidated account", () => {
    const alice = v2.decodeUserAccount(sample("user"));
    const prices = v2.decodePriceBoard(sample("priceBoard"));
    // 0.59934 collateral + 5 lots * 0.93 - 5.0 entry; 5% and 10% of 4.65.
    expect(health(alice, prices, Number(prices.slots[0].publishTime))).toEqual({
      equity: 249_340n, initial: 465_000n, maintenance: 232_500n, stale: false,
    });
  });

  it("counts funding owed, rounding the payer up", () => {
    const u = user(A, 1_000n, [{ market: 0, base: 3n, entry: 3_000n, fundingIndex: 0n }]);
    const b = board(1_000n, 100, { fundingIndex: 1_000_001n });
    // 3 * 1_000_001 / 1e6 = 3.000003, owed 4.
    expect(health(u, b, 100).equity).toBe(1_000n - 4n);
  });

  it("raises initial margin with a wide confidence and counts reservations of the live epoch only", () => {
    const u = user(A, 10_000n, [{ market: 0, base: 1n, entry: 1_000n, reservedMargin: 50n, bookEpoch: 7 }]);
    // 0.5% confidence halves leverage 10 -> 5: 20% initial margin.
    const wide = board(1_000n, 100, { confidence: 5n, bookEpoch: 7 });
    expect(health(u, wide, 100).initial).toBe(200n + 50n);
    expect(health(u, board(1_000n, 100, { bookEpoch: 8 }), 100).initial).toBe(100n);
  });
});

describe("liquidation scan", () => {
  const b = board(1_000_000n, 100);
  const under = user(A, 10_000n, [{ market: 0, base: 1n, entry: 1_050_000n }]); // equity -40k
  const worse = user(B, 0n, [{ market: 0, base: 1n, entry: 1_100_000n }]); // equity -100k
  const fine = user(C, 1_000_000n, [{ market: 0, base: 1n, entry: 1_000_000n }]);

  it("lists accounts under maintenance, worst first, with their markets", () => {
    expect(liquidationCandidates([under, fine, worse], b, 100, new Set())).toEqual([
      { owner: B, markets: [0] },
      { owner: A, markets: [0] },
    ]);
  });

  it("skips stale prices and accounts that refused recently", () => {
    expect(liquidationCandidates([under], b, 111, new Set())).toEqual([]);
    expect(liquidationCandidates([under, worse], b, 100, new Set([B]))).toEqual([{ owner: A, markets: [0] }]);
  });

  it("retries without the LP vault only on the program's InsufficientMargin", () => {
    // As the rollup reports it, and as a simulation log does.
    expect(retryWithoutLp('{"InstructionError":[1,{"Custom":28694}]}')).toBe(true);
    expect(retryWithoutLp("Program failed: custom program error: 0x7016")).toBe(true);
    expect(retryWithoutLp('{"InstructionError":[1,{"Custom":28706}]}')).toBe(false); // NotLiquidatable
    expect(retryWithoutLp("not confirmed: 5sig")).toBe(false);
    expect(retryWithoutLp(null)).toBe(false); // a dry run
  });
});

describe("checkpoint decision", () => {
  const policy: CheckpointPolicy = { cadenceSeconds: 60, notionalAtRisk: 10_000_000n, minGapSeconds: 5 };
  const ckpt = (extra: Partial<v2.Checkpoint> = {}): v2.Checkpoint => ({
    inProgress: 0, completeId: 1n, pendingId: 1n, finishedAt: 1_000n, usersWritten: 0n, dirtyUsers: 0n, dirtyRemaining: 0n, ...extra,
  });
  const market = (extra: Partial<v2.Market> = {}) => ({ ...v2.decodeMarket(sample("market")), eventsPushed: 2n, eventsConsumed: 2n, needsCount: 1, ...extra });
  const b = board(1_000_000n, 1_000);
  const holder = user(A, 0n, [{ market: 0, base: 2n }]);
  const decide = (extra: Partial<Parameters<typeof checkpointDecision>[0]>) =>
    checkpointDecision({ checkpoint: ckpt(), exchange: exchange(1), markets: [market()], users: [holder], board: b, now: 1_010, policy, ...extra });

  it("resumes a checkpoint already running", () => {
    expect(decide({ checkpoint: ckpt({ inProgress: 1 }) })).toEqual({ action: "resume" });
  });

  it("waits for fills and for something to change", () => {
    expect(decide({ markets: [market({ eventsPushed: 3n })], now: 1_060 })).toEqual({ action: "idle", reason: "fills pending: consume first" });
    expect(decide({ markets: [market({ needsCount: 0 })] })).toEqual({ action: "idle", reason: "nothing changed" });
    expect(decide({})).toEqual({ action: "idle", reason: "not due" });
  });

  it("runs for waiting withdrawals, on the cadence, or when enough notional is unchecked", () => {
    expect(decide({ users: [user(A, 0n, [{ market: 0, base: 2n }], { withdrawDebitedTotal: 5n, ckptLimit: 4n })] })).toEqual({ action: "run", reason: "withdrawals waiting" });
    expect(decide({ now: 1_060 })).toEqual({ action: "run", reason: "cadence" });
    expect(decide({ users: [user(A, 0n, [{ market: 0, base: 10n }])] })).toEqual({ action: "run", reason: "notional at risk" });
    // A dirty account alone (LP move, liquidation reward) also makes it due.
    expect(decide({ markets: [market({ needsCount: 0 })], checkpoint: ckpt({ dirtyUsers: 1n }), now: 1_060 }).action).toBe("run");
  });

  it("mirrors the limit checkpoint.rs would write", () => {
    const long = (collateral: bigint, entry: bigint, debited: bigint) => user(A, collateral, [{ market: 0, base: 2n, entry }], { withdrawDebitedTotal: debited });
    // equity 1,100,000, initial 200,000: free is 900,000, under the 1,000,000 of collateral.
    expect(checkpointLimit(long(1_000_000n, 1_900_000n, 7n), b, 1_010)).toBe(900_007n);
    // Free collateral never exceeds the collateral itself.
    expect(checkpointLimit(long(100n, 0n, 7n), b, 1_010)).toBe(107n);
    // A stale price counts only the negative part.
    expect(checkpointLimit(long(1_000_000n, 1_900_000n, 7n), b, 1_011)).toBe(7n);
    // Under initial margin the shortfall comes off the limit, down to zero.
    expect(checkpointLimit(long(0n, 2_500_000n, 800_000n), b, 1_010)).toBe(100_000n);
    expect(checkpointLimit(long(0n, 2_500_000n, 100n), b, 1_010)).toBe(0n);
  });

  it("takes no checkpoint for a withdrawal that one would not pay sooner", () => {
    const idle = { action: "idle", reason: "not due" };
    // Inside the deposits credited since the last record: L1 pays it already.
    expect(decide({ users: [user(A, 0n, [], { creditedDeposits: 5n, withdrawDebitedTotal: 5n })] })).toEqual(idle);
    expect(decide({ users: [user(A, 0n, [{ market: 0, base: 2n }], { creditedDeposits: 9n, ckptDeposits: 8n, withdrawDebitedTotal: 5n, ckptLimit: 4n })] })).toEqual(idle);
    // Flat and clean: CheckpointUser would refuse it, so its record cannot change.
    expect(decide({ users: [user(A, 0n, [], { withdrawDebitedTotal: 5n, ckptLimit: 4n })] })).toEqual(idle);
    // Under initial margin: a new record would only lower the limit. This once ran a checkpoint on every tick.
    const under = user(A, 0n, [{ market: 0, base: 2n, entry: 2_500_000n }], { withdrawDebitedTotal: 5n, ckptLimit: 4n });
    expect(decide({ users: [under] })).toEqual(idle);
    // Once written, the same account is not waiting any more.
    const written = user(A, 0n, [{ market: 0, base: 2n }], { withdrawDebitedTotal: 5n, ckptLimit: 5n });
    expect(decide({ users: [written] })).toEqual(idle);
    // A slot of a closed market makes an otherwise clean account writable.
    const closedSlot = user(A, 0n, [{ market: 1 }], { withdrawDebitedTotal: 5n, ckptLimit: 4n });
    expect(decide({ users: [closedSlot], exchange: exchange(2, 0b10n) })).toEqual({ action: "run", reason: "withdrawals waiting" });
  });

  it("spaces out the checkpoints the cadence did not ask for", () => {
    const waiting = [user(A, 0n, [{ market: 0, base: 2n }], { withdrawDebitedTotal: 5n, ckptLimit: 4n })];
    const spaced = { cadenceSeconds: 1_000, notionalAtRisk: 10_000_000n, minGapSeconds: 300 };
    expect(decide({ users: waiting, policy: spaced })).toEqual({ action: "idle", reason: "withdrawals waiting: next checkpoint in 290 s" });
    expect(decide({ users: waiting, policy: spaced, now: 1_300 })).toEqual({ action: "run", reason: "withdrawals waiting" });
    expect(decide({ users: [user(A, 0n, [{ market: 0, base: 10n }])], policy: spaced })).toEqual({ action: "idle", reason: "notional at risk: next checkpoint in 290 s" });
    // The default gap is five minutes, and the cadence is never held back by it.
    expect(decide({ users: waiting, policy: { cadenceSeconds: 1_000, notionalAtRisk: 10_000_000n }, now: 1_299 }).action).toBe("idle");
    expect(decide({ users: waiting, policy: { ...spaced, cadenceSeconds: 60 }, now: 1_060 })).toEqual({ action: "run", reason: "cadence" });
  });

  it("estimates one commit per user due, per open market, for the board and for the checkpoint", () => {
    // The 14 Dec checkpoint: 8 users and 4 markets cost exactly 14,000,000 lamports.
    expect(checkpointEstimate(8, 4)).toBe(14_000_000n);
    expect(checkpointEstimate(0, 1)).toBe(3_000_000n);
  });

  it("holds early checkpoints to the daily budget and never the cadence", () => {
    const waiting = [user(A, 0n, [{ market: 0, base: 2n }], { withdrawDebitedTotal: 5n, ckptLimit: 4n })];
    const big = [user(A, 0n, [{ market: 0, base: 10n }])];
    const budget = (spent24h: bigint) => ({ spent24h, estimate: 14_000_000n, dailyLamports: 60_000_000n });
    // 46 + 14 = 60 fits exactly; one lamport more does not.
    expect(decide({ users: waiting, budget: budget(46_000_000n) })).toEqual({ action: "run", reason: "withdrawals waiting" });
    expect(decide({ users: waiting, budget: budget(46_000_001n) })).toEqual({
      action: "idle",
      reason: "budget: withdrawals waiting, but 46000001 lamports spent in 24 h plus 14000000 for this checkpoint exceed 60000000",
    });
    const blocked = decide({ users: big, budget: budget(60_000_000n) });
    expect(blocked.action).toBe("idle");
    expect(blocked.action === "idle" && blocked.reason).toMatch(/^budget: notional at risk/);
    // The cadence runs with the budget long gone (a lost ledger counts as spent).
    expect(decide({ users: waiting, now: 1_060, budget: budget(600_000_000n) })).toEqual({ action: "run", reason: "cadence" });
    // The gap is checked first, a running checkpoint is always resumed, and nothing due stays idle.
    const spaced = { cadenceSeconds: 1_000, notionalAtRisk: 10_000_000n, minGapSeconds: 300 };
    expect(decide({ users: waiting, policy: spaced, budget: budget(60_000_000n) })).toEqual({ action: "idle", reason: "withdrawals waiting: next checkpoint in 290 s" });
    expect(decide({ checkpoint: ckpt({ inProgress: 1 }), budget: budget(60_000_000n) })).toEqual({ action: "resume" });
    expect(decide({ budget: budget(60_000_000n) })).toEqual({ action: "idle", reason: "not due" });
  });

  it("includes changed, holding, dirty and closed-slot users once, without closed markets", () => {
    const ex = exchange(3, 0b10n);
    const users = [
      user(A, 0n, [{ market: 0, base: 1n }, { market: 1, base: 0n }, { market: 2, flags: v2.POSITION_DIRTY }]),
      user(B, 0n, [{ market: 1 }]), // only a closed market's slot
      user(C, 0n, [{ market: 0 }], { flags: v2.USER_DIRTY, ckptId: 9n }), // already written in run 9
      user(address("11111111111111111111111111111112"), 5n), // flat and clean
    ];
    expect(checkpointUsers(ex, users, 9n)).toEqual([
      { owner: A, positionMarkets: [0, 2] },
      { owner: B, positionMarkets: [] },
    ]);
    expect(openMarkets(ex)).toEqual([0, 2]);
  });
});

describe("payout mirrors custody.rs pay_withdrawal", () => {
  // The fixture's user: record 65537048577 with limit 0 and 1,100,000 of deposits counted in it.
  const alice = v2.decodeUserAccount(sample("user"));
  const running = v2.decodeCheckpoint(sample("checkpoint")); // complete id 0, 65537048576 in progress
  const complete = { ...running, inProgress: 0, completeId: alice.ckptId };
  const open = { ...v2.decodeExchange(sample("exchange")), pause: 0 };
  const receipt = (depositedTotal: bigint, paidTotal = 0n): v2.Receipt => ({ owner: alice.owner, depositedTotal, paidTotal });
  const ticket = (requestedTotal: bigint): v2.WithdrawTicket => ({ owner: alice.owner, requestedTotal });
  const decide = (extra: Partial<Parameters<typeof payoutDecision>[0]>) =>
    payoutDecision({ exchange: open, checkpoint: complete, user: alice, receipt: receipt(1_600_000n), ticket: ticket(400_000n), ...extra });

  it("decodes the layouts the fixture records for the receipt and the ticket", () => {
    const build = (disc: string, layout: { size: number; fields: Record<string, number> }, values: Record<string, bigint>) => {
      const bytes = new Uint8Array(layout.size);
      bytes.set(new TextEncoder().encode(disc));
      bytes.set(sample("user").subarray(16, 48), layout.fields.owner);
      for (const [field, value] of Object.entries(values)) new DataView(bytes.buffer).setBigUint64(layout.fields[field], value, true);
      return bytes;
    };
    const r = v2.decodeReceipt(build("EQ2RCPT_", fixture.layouts.Receipt, { deposited_total: 1_600_000n, paid_total: 7n }));
    const k = v2.decodeWithdrawTicket(build("EQ2TICKT", fixture.layouts.WithdrawTicket, { requested_total: 400_000n }));
    expect(r).toEqual(receipt(1_600_000n, 7n));
    expect(k).toEqual(ticket(400_000n));
    expect(decide({ receipt: r, ticket: k })).toEqual({ pay: true, amount: 399_993n });
  });

  it("pays a request inside the deposits made since the record, up to them", () => {
    // 500,000 deposited since the record, limit 0.
    expect(decide({})).toEqual({ pay: true, amount: 400_000n });
    expect(decide({ ticket: ticket(700_000n) })).toEqual({ pay: true, amount: 500_000n });
    expect(decide({ ticket: ticket(700_000n), receipt: receipt(1_600_000n, 500_000n) })).toEqual({ pay: false, reason: "nothing payable" });
    // Deposits below what the record counted add nothing (saturating, as in the program).
    expect(payable(alice, ticket(700_000n), receipt(1_000_000n))).toBe(0n);
  });

  it("pays profit up to the limit the checkpoint wrote, less what was paid", () => {
    const profit = { ...alice, ckptLimit: 900_000n };
    expect(decide({ user: profit, receipt: receipt(1_100_000n, 300_000n), ticket: ticket(800_000n) })).toEqual({ pay: true, amount: 500_000n });
    expect(decide({ user: profit, receipt: receipt(1_100_000n, 300_000n), ticket: ticket(950_000n) })).toEqual({ pay: true, amount: 600_000n });
    expect(decide({ user: profit, receipt: receipt(1_100_000n, 900_000n), ticket: ticket(950_000n) })).toEqual({ pay: false, reason: "nothing payable" });
    // The cap saturates at u64::MAX instead of wrapping.
    const max = (1n << 64n) - 1n;
    expect(payable({ ...alice, ckptLimit: max }, ticket(max), receipt(1_600_000n, 1n))).toBe(max - 1n);
  });

  it("never sends while the record is ahead of the last complete checkpoint, or paused", () => {
    // The fixture's checkpoint is still running: the program answers CheckpointAhead.
    expect(decide({ checkpoint: running })).toEqual({ pay: false, reason: "record ahead of the last complete checkpoint" });
    expect(decide({ checkpoint: { ...complete, completeId: alice.ckptId - 1n } }).pay).toBe(false);
    expect(decide({ checkpoint: { ...complete, completeId: alice.ckptId + 1n } }).pay).toBe(true);
    expect(decide({ exchange: { ...open, pause: v2.PAUSE_WITHDRAWALS } })).toEqual({ pay: false, reason: "withdrawals paused" });
    expect(decide({ ticket: { owner: B, requestedTotal: 400_000n } })).toEqual({ pay: false, reason: "accounts of different owners" });
  });

  it("backs off from 15 s to 15 minutes, doubling", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 50].map(payoutBackoffSeconds)).toEqual([0, 15, 30, 60, 120, 240, 480, 900, 900, 900]);
  });
});

describe("consume and funding", () => {
  it("passes each maker once, in ring order", () => {
    const ring = { ...v2.decodeFillRing(sample("ring")) };
    const event = (maker: Address) => ({ ...v2.decodeFillEvent(sample("ring"), 0), maker });
    ring.events = [event(B), event(A), event(B), event(C)];
    expect(makersToConsume(ring, 3)).toEqual([B, A]);
  });

  it("cranks funding on its interval while the price is fresh and the market trades", () => {
    const m = { ...v2.decodeMarket(sample("market")), fundingUpdatedAt: 1_000n, mode: v2.MODE_ACTIVE };
    const slot = board(1_000n, 1_055).slots[0];
    expect(fundingDue(m, slot, 1_059, 60)).toBe(false);
    expect(fundingDue(m, slot, 1_060, 60)).toBe(true);
    expect(fundingDue(m, slot, 1_066, 60)).toBe(false); // price 11 s old
    expect(fundingDue({ ...m, mode: v2.MODE_HALTED }, slot, 1_060, 60)).toBe(false);
  });
});

describe("reporter", () => {
  const cfg = { scale: 1_000_000, maxQuoteAgeSeconds: 5 };
  const slot = board(100_000_000n, 1_000).slots[0];
  // oracle.rs check_post, for checking what we post.
  const accepted = (price: bigint, publishTime: number, confidence = 0n) => {
    const limit = BigInt(Math.min(50 + 10 * (publishTime - 1_000), 1_000));
    const moved = (price > slot.price ? price - slot.price : slot.price - price) * 10_000n;
    return moved <= limit * slot.price && confidence <= price / 100n;
  };
  const quote = (price: number, confidence: number, asOf = 1_001) => ({ price, confidence, asOf, degraded: false });

  it("posts the index price in atoms with its confidence", () => {
    expect(nextPost(quote(100.25, 0.05), slot, 1_001, cfg)).toEqual({
      post: true, price: 100_250_000n, confidence: 50_000n, publishTime: 1_001, clamped: false, confidencePct: 0.05, limitPct: 1,
    });
    expect(nextPost({ price: 100, confidence: 0, asOf: new Date(1_001_000).toISOString(), degraded: false }, slot, 1_001, cfg).post).toBe(true);
    // The fields the index service gained change nothing: the keeper decides from price and confidence.
    const newer = { ...quote(100.25, 0.05), confidencePct: 0.05, confidenceBasis: "max deviation", sources: 3, tradable: false, pauseReason: "x" };
    expect(nextPost(newer, slot, 1_001, cfg)).toEqual(nextPost(quote(100.25, 0.05), slot, 1_001, cfg));
  });

  it("refuses degraded, old or missing quotes, and says how wide they were", () => {
    const base = quote(100, 0.5);
    expect(nextPost({ ...base, degraded: true }, slot, 1_001, cfg)).toEqual({ post: false, reason: "index degraded", confidencePct: 0.5, limitPct: 1 });
    expect(nextPost({ ...base, asOf: 990 }, slot, 1_001, cfg)).toMatchObject({ post: false, reason: "quote stale" });
    expect(nextPost({ ...base, price: 0 }, slot, 1_001, cfg)).toEqual({ post: false, reason: "no price", confidencePct: null, limitPct: 1 });
    expect(nextPost({ ...base, confidence: Number.NaN }, slot, 1_001, cfg)).toEqual({ post: false, reason: "no confidence", confidencePct: null, limitPct: 1 });
    expect(nextPost({ ...base, confidence: -1 }, slot, 1_001, cfg)).toMatchObject({ post: false, reason: "no confidence" });
  });

  it("refuses a 12% spread with the sentence instead of posting a smaller confidence", () => {
    // Issuers 12% apart around 900: once posted as 0.9%.
    expect(nextPost(quote(100, 12), slot, 1_001, cfg)).toEqual({
      post: false, reason: "confidence 12.00% above the 1.00% limit", confidencePct: 12, limitPct: 1,
    });
    expect(nextPost(quote(100, 1.24), slot, 1_001, cfg)).toMatchObject({ post: false, reason: "confidence 1.24% above the 1.00% limit" });
  });

  it("holds the confidence to exactly what oracle.rs accepts, in whole atoms", () => {
    const small = { scale: 1, maxQuoteAgeSeconds: 5 };
    const at = (price: bigint) => board(price, 1_000).slots[0];
    // check_post: 10,000 takes 100 and refuses 101; 10,099 / 100 is still 100.
    expect(nextPost(quote(10_000, 100), at(10_000n), 1_001, small)).toMatchObject({ post: true, confidence: 100n, confidencePct: 1 });
    expect(nextPost(quote(10_000, 101), at(10_000n), 1_001, small)).toMatchObject({ post: false, reason: "confidence 1.01% above the 1.00% limit" });
    expect(nextPost(quote(10_099, 100), at(10_099n), 1_001, small)).toMatchObject({ post: true, confidence: 100n });
    expect(nextPost(quote(10_099, 101), at(10_099n), 1_001, small)).toMatchObject({ post: false, reason: "confidence 1.01% above the 1.00% limit" });
    // What it posts, the program takes; one atom more and neither does.
    for (const confidence of [999_999, 1_000_000, 1_000_001]) {
      const d = nextPost(quote(100, confidence / 1e6), slot, 1_001, cfg);
      expect(d.post).toBe(accepted(100_000_000n, 1_001, BigInt(confidence)));
      if (d.post) expect(d.confidence).toBe(BigInt(confidence));
    }
  });

  it("posts 0.95% on a fresh slot and refuses it on a stale one, which resumes at 0.8%", () => {
    // Fresh: the last post is at most 10 s old.
    expect(nextPost(quote(100, 0.95, 1_010), slot, 1_010, cfg)).toMatchObject({ post: true, confidence: 950_000n, confidencePct: 0.95, limitPct: 1 });
    // Stale: 11 s. Nothing but the slot's age changed.
    expect(nextPost(quote(100, 0.95, 1_011), slot, 1_011, cfg)).toEqual({
      post: false, reason: "confidence 0.95% above the 0.80% limit", confidencePct: 0.95, limitPct: 0.8,
    });
    expect(nextPost(quote(100, 0.75, 1_011), slot, 1_011, cfg)).toMatchObject({ post: true, confidence: 750_000n, confidencePct: 0.75, limitPct: 0.8 });
    expect(nextPost(quote(100, 0.8, 1_011), slot, 1_011, cfg).post).toBe(true);
    expect(nextPost(quote(100, 0.800001, 1_011), slot, 1_011, cfg)).toMatchObject({ post: false, reason: "confidence 0.81% above the 0.80% limit" });
    // Once that post lands the slot is fresh, and 0.95% is posted again. A slot never posted starts stale.
    const resumed = board(100_000_000n, 1_011).slots[0];
    expect(nextPost(quote(100, 0.95, 1_012), resumed, 1_012, cfg).post).toBe(true);
    const never = board(0n, 0).slots[0];
    expect(nextPost(quote(100, 0.95, 1_012), never, 1_012, cfg)).toMatchObject({ post: false, limitPct: 0.8 });
    expect(nextPost(quote(100, 0.75, 1_012), never, 1_012, cfg)).toMatchObject({ post: true, price: 100_000_000n });
    expect([confidenceLimitBps(slot, 1_010), confidenceLimitBps(slot, 1_011), confidenceLimitBps(never, 1_012)]).toEqual([100n, 80n, 80n]);
  });

  it("measures the confidence against the lower of the quote and the stepped price", () => {
    // Stepping up to 100.6 from a quote of 150 with 1.2 of confidence: 0.8% of the quote, 1.19% of the post. The program would refuse it.
    const up = nextPost(quote(150, 1.2), slot, 1_001, cfg);
    expect(up).toEqual({ post: false, reason: "confidence 1.20% above the 1.00% limit", confidencePct: 1.2, limitPct: 1 });
    expect(accepted(100_600_000n, 1_001, 1_200_000n)).toBe(false);
    // Stepping down to 99.4 from a quote of 50 with 0.6: the program would take it, but it is 1.2% of the quote.
    expect(nextPost(quote(50, 0.6), slot, 1_001, cfg)).toMatchObject({ post: false, reason: "confidence 1.20% above the 1.00% limit" });
    expect(nextPost(quote(50, 0.5), slot, 1_001, cfg)).toMatchObject({ post: true, price: 99_400_000n, confidence: 500_000n, clamped: true, confidencePct: 1 });
  });

  it("steps toward a far price by exactly the program's move cap, both ways", () => {
    for (const target of [150, 50]) {
      const d = nextPost({ price: target, confidence: 0, asOf: 1_001, degraded: false }, slot, 1_001, cfg);
      if (!d.post) throw new Error(d.reason);
      expect(d.clamped).toBe(true);
      // One second allows 0.6%.
      expect(d.price).toBe(target > 100 ? 100_600_000n : 99_400_000n);
      expect(accepted(d.price, d.publishTime)).toBe(true);
      expect(accepted(d.price + (target > 100 ? 1n : -1n), d.publishTime)).toBe(false);
    }
  });

  it("never reuses or runs ahead of a publish time", () => {
    const d = nextPost({ price: 100, confidence: 0, asOf: 1_000, degraded: false }, slot, 1_000, cfg);
    expect(d.post && d.publishTime).toBe(1_001);
    expect(nextPost({ price: 100, confidence: 0, asOf: 997, degraded: false }, board(100_000_000n, 1_002).slots[0], 997, cfg))
      .toMatchObject({ post: false, reason: "last post is ahead of the clock" });
  });
});

describe("frozen accounts", () => {
  it("lists owners with a position in a market whose slot is stale, and nobody else", () => {
    const b = board(1_000n, 1_000);
    b.slots[1] = { ...b.slots[1], publishTime: 900n }; // market 1 has not been posted for 110 s
    const users = [
      user(A, 0n, [{ market: 0, base: 2n }, { market: 1, base: -1n }]), // one stale position freezes the account
      user(B, 0n, [{ market: 0, base: 2n }]),
      user(C, 0n, [{ market: 1, base: 0n, openOrders: 2 }]), // orders only: health does not read the price
      user(address("11111111111111111111111111111112"), 5n),
    ];
    expect(frozenAccounts(users, b, 1_010)).toEqual([A]);
    expect(users.map((u) => health(u, b, 1_010).stale)).toEqual([true, false, false, false]);
    // Eleven seconds after the last post everything held is stale.
    expect(frozenAccounts(users, b, 1_011)).toEqual([A, B]);
    expect(frozenAccounts(users, board(1_000n, 1_011), 1_011)).toEqual([]);
  });
});
