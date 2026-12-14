/**
 * The keeper's decisions, kept pure so they test without a network: what
 * to consume, when to checkpoint and whom, when to crank funding, whom to
 * liquidate, and what price to post. Health and the price-move rule mirror
 * `risk.rs` and `oracle.rs`; the program re-checks everything, so a wrong
 * guess here costs a failed transaction, never funds.
 */
import {
  BPS,
  FUNDING_SCALE,
  MAX_PRICE_AGE_SECONDS,
  MODE_ACTIVE,
  MODE_REDUCE_ONLY,
  NO_MARKET,
  PAUSE_WITHDRAWALS,
  needsCheckpoint,
  programError,
  type Checkpoint,
  type Exchange,
  type FillRing,
  type Market,
  type PriceBoard,
  type PriceSlot,
  type Receipt,
  type UserAccount,
  type WithdrawTicket,
} from "../../../clients/equinox-v2/src/index.ts";
import type { Address } from "@solana/kit";

const abs = (n: bigint) => (n < 0n ? -n : n);
const floorDiv = (a: bigint, b: bigint) => (a >= 0n ? a / b : -((-a + b - 1n) / b));
const ceilDiv = (a: bigint, b: bigint) => -floorDiv(-a, b);
const closed = (exchange: Exchange, market: number) => ((exchange.closedMarkets >> BigInt(market)) & 1n) === 1n;

/** Open market indexes, ascending: what Begin/FinishCheckpoint take. */
export function openMarkets(exchange: Exchange): number[] {
  return Array.from({ length: exchange.marketCount }, (_, i) => i).filter((i) => !closed(exchange, i));
}

// ---- consume ---------------------------------------------------------

/** Distinct maker owners of the unconsumed fills, in ring order, at most `max`. */
export function makersToConsume(ring: FillRing, max: number): Address[] {
  const seen = new Set<Address>();
  for (const event of ring.events.slice(0, max)) seen.add(event.maker);
  return [...seen];
}

// ---- health (risk.rs) ------------------------------------------------

export function initialMarginBps(slot: PriceSlot): bigint {
  const confidenceBps = slot.price > 0n ? (slot.confidence * BPS) / slot.price : 100n;
  const capped = confidenceBps < 100n ? confidenceBps : 100n;
  let leverage = (BigInt(slot.maxLeverage) * (100n - capped)) / 100n;
  if (leverage < 1n) leverage = 1n;
  const leverageBps = (BPS + leverage - 1n) / leverage;
  const imr = BigInt(slot.initialMarginBps);
  return imr > leverageBps ? imr : leverageBps;
}

export type Health = { equity: bigint; initial: bigint; maintenance: bigint; stale: boolean };

export function health(user: UserAccount, board: PriceBoard, now: number): Health {
  const h: Health = { equity: user.collateral, initial: 0n, maintenance: 0n, stale: false };
  for (const pos of user.positions) {
    if (pos.market === NO_MARKET) continue;
    const slot = board.slots[pos.market];
    if (pos.base !== 0n) {
      const owed = ceilDiv(pos.base * (slot.fundingIndex - pos.fundingIndex), FUNDING_SCALE);
      h.equity += pos.base * slot.price - pos.entry - owed;
      const size = abs(pos.base) * slot.price;
      h.initial += (size * initialMarginBps(slot)) / BPS;
      h.maintenance += (size * BigInt(slot.maintenanceMarginBps)) / BPS;
      h.stale ||= now > Number(slot.publishTime) + MAX_PRICE_AGE_SECONDS;
    }
    if (pos.bookEpoch === slot.bookEpoch) h.initial += pos.reservedMargin;
  }
  return h;
}

/**
 * Accounts under maintenance at the index price, worst first. The program
 * triggers on the median of book mid, index and last trade, so this can
 * miss an account the book already condemns or list one it spares; the
 * program's `NotLiquidatable` answer is the final word.
 */
export function liquidationCandidates(users: UserAccount[], board: PriceBoard, now: number, skip: Set<Address>) {
  return users
    .filter((u) => !skip.has(u.owner) && u.positions.some((p) => p.market !== NO_MARKET && p.base !== 0n))
    .map((u) => ({ user: u, h: health(u, board, now) }))
    .filter(({ h }) => !h.stale && h.equity < h.maintenance)
    .sort((a, b) => Number(a.h.equity - a.h.maintenance - (b.h.equity - b.h.maintenance)))
    .map(({ user }) => ({
      owner: user.owner,
      markets: user.positions.filter((p) => p.market !== NO_MARKET && p.base !== 0n).map((p) => p.market),
    }));
}

/**
 * `Liquidate` with the LP vault as backstop reverts with `InsufficientMargin`
 * when the vault cannot carry what the book left over (liquidation.rs), and
 * that takes the book fills down with it. Without the vault the book's share
 * still closes, so that failure is worth one retry.
 */
export function retryWithoutLp(error: string | null): boolean {
  return error !== null && programError(error)?.name === "InsufficientMargin";
}

// ---- checkpoint ------------------------------------------------------

export type CheckpointPolicy = {
  /** Checkpoint at least this often while anything needs one. */
  cadenceSeconds: number;
  /** ...or sooner once this much notional (quote atoms) sits unchecked. */
  notionalAtRisk: bigint;
  /** Least time between two checkpoints the cadence did not ask for: each one is paid by the fee payer. Default 300. */
  minGapSeconds?: number;
};

/** What the rollup charges the fee payer for each account a checkpoint commits. */
export const COMMIT_LAMPORTS = 1_000_000n;

/** A checkpoint commits each user it writes, each open market, the price board and itself. */
export function checkpointEstimate(usersDue: number, openMarketCount: number): bigint {
  return BigInt(usersDue + openMarketCount + 2) * COMMIT_LAMPORTS;
}

/**
 * The daily allowance for checkpoints the cadence did not ask for. The
 * cadence is never held back; a withdrawal or the notional rule starts a
 * checkpoint only while the last 24 hours of spend plus this one's estimate
 * stay inside `dailyLamports`.
 */
export type CheckpointBudget = { spent24h: bigint; estimate: bigint; dailyLamports: bigint };

export const budgetBlocks = (budget: CheckpointBudget) => budget.spent24h + budget.estimate > budget.dailyLamports;

/**
 * Users the running checkpoint `pendingId` still needs (a slot that changed
 * or holds a position, a dirty account, or a slot of a closed market), and
 * the market accounts each takes.
 */
export function checkpointUsers(exchange: Exchange, users: UserAccount[], pendingId: bigint) {
  return users
    .filter((u) => u.ckptId !== pendingId)
    .filter((u) => needsCheckpoint(u) || u.positions.some((p) => p.market !== NO_MARKET && closed(exchange, p.market)))
    .map((u) => ({
      owner: u.owner,
      positionMarkets: u.positions.filter((p) => p.market !== NO_MARKET && !closed(exchange, p.market)).map((p) => p.market),
    }));
}

/** Notional of every position that still waits for a checkpoint. */
export function uncheckedNotional(users: UserAccount[], board: PriceBoard): bigint {
  let total = 0n;
  for (const u of users) {
    for (const p of u.positions) {
      if (p.market !== NO_MARKET && ((p.flags & 1) !== 0 || p.base !== 0n)) total += abs(p.base) * board.slots[p.market].price;
    }
  }
  return total;
}

/** The payout limit `CheckpointUser` would write for `user` now (checkpoint.rs). */
export function checkpointLimit(user: UserAccount, board: PriceBoard, now: number): bigint {
  const h = health(user, board, now);
  let free = h.equity - h.initial;
  if (free > user.collateral) free = user.collateral;
  if (h.stale && free > 0n) free = 0n;
  const limit = user.withdrawDebitedTotal + free;
  return limit > 0n ? limit : 0n;
}

/**
 * Withdrawal requests a checkpoint taken now would vouch for in full. L1
 * pays up to `ckptLimit` plus the deposits credited since that record, so a
 * request inside that needs no checkpoint; an account `CheckpointUser` would
 * refuse cannot get a new record; and one whose free collateral has gone
 * negative would only be written a lower limit. Counting any of those starts
 * a checkpoint on every tick, each paid by the fee payer, and none of them
 * pays the user a lamport sooner.
 */
export function withdrawalsWaiting(exchange: Exchange, users: UserAccount[], board: PriceBoard, now: number): number {
  return users.filter((u) => {
    if (u.withdrawDebitedTotal <= u.ckptLimit + (u.creditedDeposits - u.ckptDeposits)) return false;
    if (!(needsCheckpoint(u) || u.positions.some((p) => p.market !== NO_MARKET && closed(exchange, p.market)))) return false;
    return checkpointLimit(u, board, now) >= u.withdrawDebitedTotal;
  }).length;
}

export type CheckpointDecision =
  | { action: "idle"; reason: string }
  | { action: "resume" }
  | { action: "run"; reason: string };

export function checkpointDecision(args: {
  checkpoint: Checkpoint;
  exchange: Exchange;
  markets: Market[];
  users: UserAccount[];
  board: PriceBoard;
  now: number;
  policy: CheckpointPolicy;
  /** Left out, no budget applies. */
  budget?: CheckpointBudget;
}): CheckpointDecision {
  const { checkpoint, exchange, markets, users, board, now, policy, budget } = args;
  if (checkpoint.inProgress) return { action: "resume" };
  if (markets.some((m) => m.eventsPushed !== m.eventsConsumed)) return { action: "idle", reason: "fills pending: consume first" };
  const due = markets.some((m) => m.needsCount > 0) || checkpoint.dirtyUsers > 0n;
  if (!due) return { action: "idle", reason: "nothing changed" };
  const since = now - Number(checkpoint.finishedAt);
  if (since >= policy.cadenceSeconds) return { action: "run", reason: "cadence" };
  const early =
    withdrawalsWaiting(exchange, users, board, now) > 0 ? "withdrawals waiting"
    : uncheckedNotional(users, board) >= policy.notionalAtRisk ? "notional at risk"
    : null;
  if (!early) return { action: "idle", reason: "not due" };
  const wait = (policy.minGapSeconds ?? 300) - since;
  if (wait > 0) return { action: "idle", reason: `${early}: next checkpoint in ${wait} s` };
  if (budget && budgetBlocks(budget)) {
    return {
      action: "idle",
      reason: `budget: ${early}, but ${budget.spent24h} lamports spent in 24 h plus ${budget.estimate} for this checkpoint exceed ${budget.dailyLamports}`,
    };
  }
  return { action: "run", reason: early };
}

// ---- payout (custody.rs) ---------------------------------------------

const U64_MAX = (1n << 64n) - 1n;

/** `custody.rs` `payable`: `min(requested, limit + deposits since the record) - paid`, floored at zero. */
export function payable(user: UserAccount, ticket: WithdrawTicket, receipt: Receipt): bigint {
  const depositsSince = receipt.depositedTotal > user.ckptDeposits ? receipt.depositedTotal - user.ckptDeposits : 0n;
  const sum = user.ckptLimit + depositsSince;
  const cap = sum > U64_MAX ? U64_MAX : sum;
  const due = ticket.requestedTotal < cap ? ticket.requestedTotal : cap;
  return due > receipt.paidTotal ? due - receipt.paidTotal : 0n;
}

export type PayoutDecision = { pay: false; reason: string } | { pay: true; amount: bigint };

/**
 * Whether `PayWithdrawal` on L1 would move tokens now, from the L1 copies of
 * the accounts it reads (`custody.rs` `pay_withdrawal`). It refuses while
 * withdrawals are paused and while the user's record is ahead of the last
 * complete checkpoint, and it succeeds without paying when nothing is
 * payable, so the keeper sends only when this says an amount would move.
 */
export function payoutDecision(l1: {
  exchange: Exchange;
  checkpoint: Checkpoint;
  user: UserAccount;
  receipt: Receipt;
  ticket: WithdrawTicket;
}): PayoutDecision {
  const { exchange, checkpoint, user, receipt, ticket } = l1;
  if ((exchange.pause & PAUSE_WITHDRAWALS) !== 0) return { pay: false, reason: "withdrawals paused" };
  if (user.owner !== receipt.owner || ticket.owner !== receipt.owner) return { pay: false, reason: "accounts of different owners" };
  if (user.ckptId > checkpoint.completeId) return { pay: false, reason: "record ahead of the last complete checkpoint" };
  const amount = payable(user, ticket, receipt);
  return amount > 0n ? { pay: true, amount } : { pay: false, reason: "nothing payable" };
}

/** Seconds to leave a user alone after `failures` failed payouts in a row: 15, 30, ... up to 15 minutes. */
export function payoutBackoffSeconds(failures: number): number {
  return failures <= 0 ? 0 : Math.min(15 * 2 ** Math.min(failures - 1, 10), 900);
}

// ---- funding ---------------------------------------------------------

export function fundingDue(market: Market, slot: PriceSlot, now: number, intervalSeconds: number): boolean {
  const tradable = market.mode === MODE_ACTIVE || market.mode === MODE_REDUCE_ONLY;
  const fresh = slot.price > 0n && now <= Number(slot.publishTime) + MAX_PRICE_AGE_SECONDS;
  return tradable && fresh && now - Number(market.fundingUpdatedAt) >= intervalSeconds;
}

// ---- reporter (oracle.rs) --------------------------------------------

/**
 * `GET /v1/index/:symbol` as the index service promises it. `confidence` is
 * absolute, in the unit of `price`, and not capped. The fields after
 * `degraded` are newer and may be absent; the keeper decides from `price`
 * and `confidence` alone, so it runs against a service that lacks them.
 */
export type IndexQuote = {
  price: number;
  confidence: number;
  asOf: string | number;
  degraded: boolean;
  confidencePct?: number;
  confidenceBasis?: string;
  sources?: number;
  tradable?: boolean;
  pauseReason?: string | null;
};

export type ReporterConfig = {
  /** Quote atoms per lot for a price of 1.0 (for example 1e6 for USDC and 1-unit lots). */
  scale: number;
  /** Quotes older than this are not posted. */
  maxQuoteAgeSeconds: number;
};

const maxMoveBps = (elapsed: number) => Math.min(50 + 10 * Math.max(0, elapsed), 1_000);

/** The program refuses a post whose confidence is above 1% of its price (`oracle.rs` `MAX_CONFIDENCE_DIVISOR`). */
export const MAX_CONFIDENCE_BPS = 100n;
/** A market whose slot has gone stale is posted again only at or under 0.8%, so one hovering at the limit does not flap. */
export const RESUME_CONFIDENCE_BPS = 80n;

/** A slot the program no longer trusts: older than its maximum price age (`risk.rs`). Never posted counts. */
export const slotStale = (slot: PriceSlot, now: number) => now > Number(slot.publishTime) + MAX_PRICE_AGE_SECONDS;

/**
 * The confidence limit for the next post to `slot`, in bps of the posted
 * price: the program's 1% while the slot is fresh, 0.8% once it is stale.
 * It reads only the slot, so it is the same after a restart.
 */
export const confidenceLimitBps = (slot: PriceSlot, now: number) => (slotStale(slot, now) ? RESUME_CONFIDENCE_BPS : MAX_CONFIDENCE_BPS);

/** Confidence in bps of `price`, rounded up: it exceeds a limit exactly when `confidence > price * limit / 10,000` in whole atoms, the program's own comparison. */
const confidenceBps = (confidence: bigint, price: bigint) => ceilDiv(confidence * BPS, price);
const pct = (bps: bigint) => Number(bps) / 100;

/**
 * `confidencePct` is null when the quote has no usable price. Both are
 * percent of the lower of the quote's price and the price the post would
 * carry (they differ only while the move cap holds the post back).
 */
export type PostDecision =
  | { post: false; reason: string; confidencePct: number | null; limitPct: number }
  | { post: true; price: bigint; confidence: bigint; publishTime: number; clamped: boolean; confidencePct: number; limitPct: number };

/**
 * What to post for a quote: converted to atoms, refused when degraded or
 * old, and moved at most as far as the program's move cap allows from the
 * last post, so a fast market is followed in steps instead of failing. The
 * confidence is posted as quoted or not at all: one above the limit (see
 * `confidenceLimitBps`), measured against the quote's own price and against
 * the price being posted as the program does, is refused, never reduced.
 */
export function nextPost(quote: IndexQuote, slot: PriceSlot, now: number, config: ReporterConfig): PostDecision {
  const limitBps = confidenceLimitBps(slot, now);
  const limitPct = pct(limitBps);
  const quoted = quote.price > 0 ? BigInt(Math.round(quote.price * config.scale)) : 0n;
  let price = quoted;
  const confidence = quote.confidence >= 0 ? BigInt(Math.round(quote.confidence * config.scale)) : -1n;
  // The program compares the confidence with the price posted; the quote must also pass on its own price.
  const width = () => (quoted > 0n && confidence >= 0n ? confidenceBps(confidence, price < quoted ? price : quoted) : null);
  const refuse = (reason: string): PostDecision => {
    const bps = width();
    return { post: false, reason, confidencePct: bps === null ? null : pct(bps), limitPct };
  };
  if (quote.degraded) return refuse("index degraded");
  const asOf = typeof quote.asOf === "number" ? quote.asOf : Date.parse(quote.asOf) / 1000;
  if (!Number.isFinite(asOf) || now - asOf > config.maxQuoteAgeSeconds) return refuse("quote stale");
  if (price <= 0n) return refuse("no price");
  if (confidence < 0n) return refuse("no confidence");
  const publishTime = Math.max(now, Number(slot.publishTime) + 1);
  if (publishTime > now + 2) return refuse("last post is ahead of the clock");
  let clamped = false;
  if (slot.price > 0n) {
    const limit = (slot.price * BigInt(maxMoveBps(publishTime - Number(slot.publishTime)))) / BPS;
    if (price > slot.price + limit) [price, clamped] = [slot.price + limit, true];
    if (price < slot.price - limit) [price, clamped] = [slot.price - limit, true];
  }
  // A step toward a far price carries the quote's full confidence, so the lower of the two prices decides.
  const bps = confidenceBps(confidence, price < quoted ? price : quoted);
  if (bps > limitBps) return refuse(`confidence ${pct(bps).toFixed(2)}% above the ${limitPct.toFixed(2)}% limit`);
  return { post: true, price, confidence, publishTime, clamped, confidencePct: pct(bps), limitPct };
}

/**
 * Owners holding a position in a market whose slot is stale. The program
 * counts such an account's health as stale (`risk.rs`), which refuses its
 * withdrawals and its liquidation in every market until the slot is posted
 * again.
 */
export function frozenAccounts(users: UserAccount[], board: PriceBoard, now: number): Address[] {
  return users
    .filter((u) => u.positions.some((p) => p.market !== NO_MARKET && p.base !== 0n && slotStale(board.slots[p.market], now)))
    .map((u) => u.owner);
}
