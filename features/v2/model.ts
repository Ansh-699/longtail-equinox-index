/**
 * What the v2 terminal shows, computed from decoded accounts. The margin
 * arithmetic mirrors `risk::health` in programs/equinox-v2 so the numbers
 * agree with what the program will accept; funding owed is not included, so
 * equity and free collateral are estimates.
 */
import { NO_MARKET, type BookOrder, type BookPage, type PriceSlot, type Receipt, type UserAccount, type WithdrawTicket } from "@/clients/equinox-v2/src";

export const ATOMS_PER_USDC = 1_000_000;
/** `risk::MAX_PRICE_AGE`: older index prices put a market into reduce-only. */
export const MAX_PRICE_AGE_SECONDS = 10;
/** `oracle::MAX_CONFIDENCE_DIVISOR`: the program refuses a price whose confidence is above 1% of it. */
export const MAX_CONFIDENCE_PCT = 1;
export const BID = 0;
export const ASK = 1;

const BPS = 10_000n;

/**
 * The margin rate the program applies to a market: the larger of the market's own initial margin
 * and 1 / the leverage it allows, which shrinks linearly from `maxLeverage` to 1x as the index
 * price's confidence widens to 1% of the price (`risk::initial_margin_bps`).
 */
export function initialMarginBps(slot: PriceSlot): bigint {
  const confidenceBps = slot.price > 0n ? (slot.confidence * BPS) / slot.price : 100n;
  const capped = confidenceBps > 100n ? 100n : confidenceBps;
  const allowed = (BigInt(slot.maxLeverage) * (100n - capped)) / 100n;
  const leverage = allowed < 1n ? 1n : allowed;
  const leverageBps = (BPS + leverage - 1n) / leverage;
  const own = BigInt(slot.initialMarginBps);
  return own > leverageBps ? own : leverageBps;
}

/** Atoms of the collateral (6 decimals) as dollars. */
export const usd = (atoms: bigint): number => Number(atoms) / ATOMS_PER_USDC;
/** An on-chain price (atoms per lot) as dollars per share. */
export const priceUsd = (price: bigint, scale: number): number => Number(price) / scale;
/**
 * The board price to put on screen, or null. The index is built from CoinGecko data, and the index
 * service keeps none of it past 24 hours. The board keeps a closed market's last post for as long
 * as nobody posts again, so a post older than that is not shown as a price. `now` is in seconds.
 */
export const MAX_SHOWN_PRICE_AGE_SECONDS = 86_400;
export const shownPrice = (slot: PriceSlot | undefined, scale: number, now: number): number | null =>
  slot && slot.price > 0n && now - Number(slot.publishTime) < MAX_SHOWN_PRICE_AGE_SECONDS ? priceUsd(slot.price, scale) : null;
/** A size in lots as shares. */
export const sharesOf = (lots: bigint, scale: number): number => (Number(lots) * scale) / ATOMS_PER_USDC;

const MAX_I64 = (1n << 63n) - 1n;
const positiveI64 = (value: bigint) => value > 0n && value <= MAX_I64 ? value : null;

/** Parse text before any floating-point conversion, including halfway ticks. */
function decimal(text: string | number) {
  const match = /^(?=\d|\.\d)(\d{0,19})(?:\.(\d{0,12}))?$/.exec(String(text).trim());
  if (!match) return null;
  const fraction = match[2] ?? "";
  return { units: BigInt(match[1] + fraction), divisor: 10n ** BigInt(fraction.length) };
}

export function usdcAtoms(text: string) {
  const parsed = decimal(text);
  if (!parsed || parsed.divisor > BigInt(ATOMS_PER_USDC)) return null;
  return positiveI64(parsed.units * BigInt(ATOMS_PER_USDC) / parsed.divisor);
}

/** Round inward. Never pay above the buyer's maximum or sell below the seller's minimum. */
function tickLimit(units: bigint, divisor: bigint, tick: bigint, side: number) {
  if (units <= 0n || tick <= 0n || (side !== BID && side !== ASK)) return null;
  const step = tick * divisor;
  return positiveI64(((units + (side === ASK ? step - 1n : 0n)) / step) * tick);
}

export function priceFromUsd(dollars: number | string, scale: number, tick: bigint, side = BID): bigint | null {
  const parsed = decimal(dollars);
  if (!parsed || !Number.isSafeInteger(scale) || scale < 1) return null;
  return tickLimit(parsed.units * BigInt(scale), parsed.divisor, tick, side);
}

export function marketLimit(touch: bigint | undefined, side: number, tick: bigint, slippageBps: number) {
  if (!touch || touch <= 0n || tick <= 0n || touch % tick || !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 100) return null;
  return tickLimit(touch * (BPS + BigInt(side === BID ? slippageBps : -slippageBps)), BPS, tick, side);
}

/** Only whole lots. A fractional remainder never increases the signed quantity. */
export function lotsFromShares(shares: number | string, scale: number, lot: bigint): bigint | null {
  const parsed = decimal(shares);
  if (!parsed || !Number.isSafeInteger(scale) || scale < 1 || lot <= 0n) return null;
  return positiveI64(parsed.units * BigInt(ATOMS_PER_USDC) / (parsed.divisor * BigInt(scale) * lot) * lot);
}

export interface Level {
  price: bigint;
  quantity: bigint;
  orders: number;
  /** FIFO within a price, including orders on different pages. */
  queue: BookOrder[];
  /** Lots of this level that belong to the viewer. */
  mine: bigint;
}

/** Orders on pages of the market's current epoch, for one side. */
function liveOrders(pages: readonly BookPage[], side: number, epoch: number): BookOrder[] {
  return pages.filter((p) => p.side === side && p.epoch === epoch).flatMap((p) => p.orders.filter((o) => o.quantity > 0n));
}

/** Price levels, best first: asks ascending, bids descending. */
export function bookSide(pages: readonly BookPage[], side: number, epoch: number, owner?: string): Level[] {
  const levels = new Map<bigint, Level>();
  for (const o of liveOrders(pages, side, epoch).sort((a, b) => Number(a.sequence - b.sequence))) {
    const level = levels.get(o.price) ?? { price: o.price, quantity: 0n, orders: 0, queue: [], mine: 0n };
    level.quantity += o.quantity;
    level.queue.push(o);
    level.orders += 1;
    if (owner && o.owner === owner) level.mine += o.quantity;
    levels.set(o.price, level);
  }
  return [...levels.values()].sort((a, b) => (side === ASK ? Number(a.price - b.price) : Number(b.price - a.price)));
}

/** Mirror trade::place_order with STP_ABORT. A refusal rolls back every fill. */
export function previewOrder(opposite: readonly Level[], side: number, limit: bigint, quantity: bigint, owner: string | null, postOnly = false) {
  let remaining = quantity, quote = 0n, fills = 0;
  const refused = (error: string) => ({ filled: 0n, quote: 0n, remaining: quantity, error });
  book: for (const level of opposite) {
    if (side === BID ? level.price > limit : level.price < limit) break;
    if (postOnly) return refused("This post-only order would cross the book. Adjust the limit.");
    for (const maker of level.queue) {
      if (maker.owner === owner) return refused("This would trade with your own order. Cancel it first or reduce the size.");
      const take = remaining < maker.quantity ? remaining : maker.quantity;
      quote += take * level.price;
      remaining -= take;
      // The program stops after eight maker fills, even within a single level.
      fills++;
      if (remaining === 0n || fills === 8) break book;
    }
  }
  return { filled: quantity - remaining, quote, remaining, error: null };
}

export interface MyOrder extends BookOrder { side: number }

/** The viewer's resting orders, newest last. */
export function myOrders(pages: readonly BookPage[], epoch: number, owner: string): MyOrder[] {
  return [BID, ASK]
    .flatMap((side) => liveOrders(pages, side, epoch).filter((o) => o.owner === owner).map((o) => ({ ...o, side })))
    .sort((a, b) => Number(a.sequence - b.sequence));
}

export function topOfBook(bids: readonly Level[], asks: readonly Level[]) {
  const bid = bids[0]?.price ?? null;
  const ask = asks[0]?.price ?? null;
  return { bid, ask, mid: bid !== null && ask !== null ? (bid + ask) / 2n : null, spread: bid !== null && ask !== null ? ask - bid : null };
}

export interface PositionView {
  market: number;
  /** Signed lots: positive long, negative short. */
  base: bigint;
  /** `entry` is the position's cost in atoms, so the average price is entry / base. */
  averagePrice: bigint | null;
  mark: bigint | null;
  /** Unrealised PnL in atoms at the index price. */
  pnl: bigint;
  /** Notional at the index price, in atoms. */
  notional: bigint;
  initialMargin: bigint;
  reserved: bigint;
  openOrders: number;
}

export function positionViews(user: UserAccount | null, slots: ReadonlyMap<number, PriceSlot>): PositionView[] {
  if (!user) return [];
  return user.positions
    .filter((p) => p.market !== NO_MARKET && (p.base !== 0n || p.openOrders > 0))
    .map((p) => {
      const slot = slots.get(p.market);
      const mark = slot && slot.price > 0n ? slot.price : null;
      const abs = p.base < 0n ? -p.base : p.base;
      const notional = mark === null ? 0n : abs * mark;
      return {
        market: p.market,
        base: p.base,
        averagePrice: p.base === 0n ? null : p.entry / p.base,
        mark,
        pnl: mark === null || p.base === 0n ? 0n : p.base * mark - p.entry,
        notional,
        initialMargin: slot ? (notional * initialMarginBps(slot)) / BPS : 0n,
        reserved: slot && p.bookEpoch === slot.bookEpoch ? p.reservedMargin : 0n,
        openOrders: p.openOrders,
      };
    });
}

/** Markets whose stale price freezes the account: each holds a position (`risk::health`). */
export function staleHoldings(positions: readonly PositionView[], slots: ReadonlyMap<number, PriceSlot>, now: number): number[] {
  return positions.filter((p) => p.base !== 0n && isStale(slots.get(p.market), now)).map((p) => p.market);
}

export interface AccountSummary {
  /** Credited collateral, after realised PnL and fees. */
  collateral: bigint;
  /** Deposited on L1 but not yet credited: the next order credits it. */
  pendingDeposit: bigint;
  pnl: bigint;
  equity: bigint;
  /** Margin held by positions and open orders. */
  margin: bigint;
  /** What can leave or back a new order, estimated. */
  free: bigint;
  /** Withdrawn so far, asked for and not yet paid, in atoms. */
  paid: bigint;
  withdrawing: bigint;
}

export function accountSummary(
  user: UserAccount | null,
  receipt: Receipt | null,
  ticket: WithdrawTicket | null,
  slots: ReadonlyMap<number, PriceSlot>,
): AccountSummary {
  const collateral = user?.collateral ?? 0n;
  const pendingDeposit = receipt && user && receipt.depositedTotal > user.creditedDeposits ? receipt.depositedTotal - user.creditedDeposits : 0n;
  const views = positionViews(user, slots);
  const pnl = views.reduce((sum, v) => sum + v.pnl, 0n);
  const margin = views.reduce((sum, v) => sum + v.initialMargin + v.reserved, 0n);
  const equity = collateral + pnl;
  const spare = equity - margin;
  // The program never lets unrealised profit leave, so free is capped at collateral.
  const free = spare < 0n ? 0n : spare > collateral ? (collateral < 0n ? 0n : collateral) : spare;
  const requested = ticket?.requestedTotal ?? 0n;
  const paid = receipt?.paidTotal ?? 0n;
  return { collateral, pendingDeposit, pnl, equity, margin, free, paid, withdrawing: requested > paid ? requested - paid : 0n };
}

export interface MarketStatus {
  state: "open" | "reduce-only" | "locked" | "halted" | "no-price";
  label: string;
  /** The market's own mode is reduce-only (`SetMarket`), whatever the age of its price. */
  byMode: boolean;
  /** Seconds since the keeper posted this market's price to the board; null without a price. */
  ageS: number | null;
  /** That post is older than the program accepts (`risk::MAX_PRICE_AGE`). */
  stale: boolean;
}

/** 45 s, 12 min, 3 h, 2 d: an age in the largest unit that still says how old. */
export function formatAge(seconds: number): string {
  if (seconds < 120) return `${Math.max(0, Math.round(seconds))} s`;
  if (seconds < 7_200) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 172_800) return `${Math.floor(seconds / 3_600)} h`;
  return `${Math.floor(seconds / 86_400)} d`;
}

/** `risk::health` counts a held position as stale on exactly this test. */
export const isStale = (slot: PriceSlot | undefined, now: number): boolean => !!slot && now > Number(slot.publishTime) + MAX_PRICE_AGE_SECONDS;

/**
 * `mode` is the board's mode for the market (state.rs MODE_*: 0 active, 1 reduce-only, 2 halted,
 * 3 closing). `now` is in seconds. A locked market refuses orders during a checkpoint.
 */
export function marketStatus(mode: number, checkpointLock: number, slot: PriceSlot | undefined, now: number): MarketStatus {
  const priced = !!slot && slot.price > 0n;
  const ageS = priced ? Math.max(0, now - Number(slot.publishTime)) : null;
  const facts = { byMode: mode === 1, ageS, stale: priced && isStale(slot, now) };
  if (mode >= 2) return { state: "halted", label: mode === 2 ? "Halted" : "Closed", ...facts };
  if (!priced) return { state: "no-price", label: "No index price yet", ...facts };
  if (checkpointLock !== 0) return { state: "locked", label: "Checkpoint running", ...facts };
  if (mode === 1) return { state: "reduce-only", label: "Reduce only", ...facts };
  if (facts.stale) return { state: "reduce-only", label: `Index price ${formatAge(ageS!)} old: reduce only`, ...facts };
  return { state: "open", label: "Open", ...facts };
}

/** What the index service (services/index, `GET /v1/index`) says about a market. A field an older deployment lacks is null. */
export interface IndexInfo {
  /** When the oldest issuer quote behind the index was last updated, unix seconds. */
  asOf: number | null;
  /** The largest distance between the index and an issuer it used, as a percentage of the price. */
  confidencePct: number | null;
  /** "max deviation", or "single-source floor" when one issuer leaves nothing to measure. */
  confidenceBasis: string | null;
  sources: number | null;
  /** Why the index is not tradable, in its own words. */
  pauseReason: string | null;
}

const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
/** An index service percentage, written the same way wherever it is shown: 1.04, then 12.4. */
const pctText = (pct: number) => pct.toFixed(pct < 2 ? 2 : 1);

export function indexInfo(row: Record<string, unknown>): IndexInfo {
  return { asOf: finite(row.asOf), confidencePct: finite(row.confidencePct), confidenceBasis: text(row.confidenceBasis), sources: finite(row.sources), pauseReason: text(row.pauseReason) };
}

/**
 * Why a market whose mode is reduce-only takes no new positions. The issuers' disagreement is
 * named only when the index measures it above the program's limit; otherwise the mode is all
 * the chain says.
 */
export function reduceOnlyReason(index: IndexInfo | null): string {
  const pct = index?.confidencePct;
  return pct != null && pct > MAX_CONFIDENCE_PCT && index?.confidenceBasis !== "single-source floor"
    ? `Closed to new positions: issuers disagree by ${pctText(pct)}%`
    : "Closed to new positions by the operator";
}

/**
 * What a stale board slot means. The program refuses a withdrawal (custody.rs), a new or larger
 * position in any market (trade.rs) and a liquidation (liquidation.rs) for an account that holds
 * a position priced by it.
 */
export function staleNotice(status: MarketStatus, index: IndexInfo | null): string | null {
  if (!status.stale || status.ageS === null) return null;
  const why = index?.pauseReason ? ` The index service reports: ${index.pauseReason}.` : "";
  return `Stale index price: the keeper last posted it ${formatAge(status.ageS)} ago (limit ${MAX_PRICE_AGE_SECONDS} s), so this market takes no new positions.${why} Accounts holding a position in it cannot withdraw until a fresh price is posted, and cannot open positions or be liquidated either.`;
}

/** Every reason the market is not simply open, as sentences. */
export function marketNotices(status: MarketStatus, index: IndexInfo | null): string[] {
  const notices: string[] = [];
  if (status.state === "halted") notices.push(status.label === "Closed" ? "This market is closed: its order books were removed." : "This market is halted: it takes no orders.");
  else if (status.byMode) notices.push(`${reduceOnlyReason(index)}. An order that reduces a position you hold is still accepted.`);
  const stale = staleNotice(status, index);
  if (stale) notices.push(stale);
  return notices;
}

/**
 * The board keeps the last confidence the keeper posted. Once the slot is stale, or the index
 * service calls the market not tradable (the keeper then posts nothing), that figure is history:
 * it no longer describes the issuers' quotes.
 */
export const boardConfidenceLags = (status: MarketStatus, index: IndexInfo | null): boolean => status.stale || !!index?.pauseReason;

/**
 * The confidence as a percentage of the price, and what the figure is. Normally it is the
 * board's own. When that lags (above), the index service's figure comes first, as the current
 * one, and the board's is labelled as its last post with its age.
 */
export function confidenceLabel(slot: PriceSlot, index: IndexInfo | null, status: MarketStatus): string {
  const pct = slot.price > 0n ? Number((slot.confidence * 1_000_000n) / slot.price) / 10_000 : 0;
  const measures = index?.confidenceBasis === "single-source floor" ? "policy haircut, one issuer"
    : index?.confidenceBasis === "max deviation" ? `largest issuer gap${index.sources ? `, ${index.sources} issuers` : ""}`
    : null;
  if (!boardConfidenceLags(status, index)) return `±${pct.toFixed(2)}% · ${measures ?? "as posted by the keeper"}`;
  const posted = `board last posted ±${pct.toFixed(2)}%${status.ageS === null ? "" : `, ${formatAge(status.ageS)} ago`}`;
  return index?.confidencePct == null ? posted : `±${pctText(index.confidencePct)}% at the index service${measures ? ` (${measures})` : ""} · ${posted}`;
}

export interface OrderInput {
  side: number;
  price: bigint | null;
  quantity: bigint | null;
  /** Index price in atoms, the marking price for margin. */
  mark: bigint | null;
  imrBps: bigint;
  free: bigint;
  /** Signed lots the account already holds in this market. */
  position: bigint;
  status: MarketStatus["state"];
  /** Expected lots executed. An IOC may leave part unfilled. */
  filled?: bigint;
  /** Lots that would rest on the book after matching a limit order. */
  resting?: bigint;
}

/** Additional initial margin, including reserves on any unfilled limit order. */
export function orderMargin(o: OrderInput) {
  if (!o.price || !o.quantity) return null;
  const resting = o.resting ?? 0n;
  const filled = o.filled ?? o.quantity - resting;
  const after = o.position + (o.side === BID ? filled : -filled);
  const mark = o.mark ?? o.price;
  const positionMargin = (base: bigint) => (base < 0n ? -base : base) * mark * o.imrBps / BPS;
  const extra = positionMargin(after) - positionMargin(o.position) + resting * o.price * o.imrBps / BPS;
  return extra > 0n ? extra : 0n;
}

/**
 * `trade::place_order` in a reduce-only market: an order that does not reduce the account's
 * position is refused (`ReduceOnly`). Null when the market is not reduce-only or the order reduces.
 */
export function reduceOnlyRefusal(status: MarketStatus["state"], side: number, position: bigint): string | null {
  if (status !== "reduce-only") return null;
  return (side === BID ? position < 0n : position > 0n) ? null : "Closed to new positions. Only an order that reduces a position you hold is accepted.";
}

/** A reason the order should not be sent, or null. The program has the final say. */
export function orderProblem(o: OrderInput): string | null {
  if (o.status === "halted") return "This market is halted.";
  if (o.status === "no-price") return "Waiting for an index price.";
  if (o.status === "locked") return "A checkpoint is running; try again in a moment.";
  if (o.price === null || !positiveI64(o.price)) return "Enter a price.";
  if (o.quantity === null || !positiveI64(o.quantity)) return "Enter a size.";
  if (o.side !== BID && o.side !== ASK) return "Choose a direction.";
  if (o.quantity * o.price > MAX_I64) return "Order value exceeds the supported range.";
  const refusal = reduceOnlyRefusal(o.status, o.side, o.position);
  if (refusal) return refusal;
  const held = o.position < 0n ? -o.position : o.position;
  // The program clips an oversized reduction. Ask for the exact size before signing.
  if (o.status === "reduce-only" && o.quantity > held) return "Reduce-only size exceeds your position.";
  const required = orderMargin(o) ?? 0n;
  if (required > o.free) return `Needs about $${usd(required).toFixed(2)} of free collateral.`;
  return null;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export const formatUsd = (value: number, digits = 2): string =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });

export const formatShares = (value: number): string =>
  value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

export interface IndexPoint { t: number; price: number }
export interface Candle { t: number; o: number; h: number; l: number; c: number }

/**
 * OHLC candles from index samples. Each candle opens at the previous close, so a series with one
 * sample a minute still draws bodies at the one-minute resolution instead of flat dashes.
 */
export function candlesFromPoints(points: readonly IndexPoint[], seconds: number): Candle[] {
  const candles: Candle[] = [];
  for (const point of points) {
    const t = Math.floor(point.t / seconds) * seconds;
    const last = candles[candles.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, point.price);
      last.l = Math.min(last.l, point.price);
      last.c = point.price;
    } else {
      const open = last ? last.c : point.price;
      candles.push({ t, o: open, h: Math.max(open, point.price), l: Math.min(open, point.price), c: point.price });
    }
  }
  return candles;
}

/** High, low and change over the trailing day of samples, and how many hours they really cover. */
export function windowStats(points: readonly IndexPoint[], seconds = 86_400) {
  if (points.length < 2) return null;
  const end = points[points.length - 1];
  const window = points.filter((point) => point.t > end.t - seconds);
  const first = window[0];
  const prices = window.map((point) => point.price);
  const change = end.price - first.price;
  return {
    high: Math.max(...prices), low: Math.min(...prices), change, changePct: first.price > 0 ? (change / first.price) * 100 : 0,
    hours: Math.max(1, Math.round((end.t - first.t) / 3_600)),
  };
}
