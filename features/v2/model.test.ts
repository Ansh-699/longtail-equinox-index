import { describe, expect, it } from "vitest";
import { NO_MARKET, type BookPage, type PriceSlot, type Receipt, type UserAccount, type WithdrawTicket } from "@/clients/equinox-v2/src";
import {
  accountSummary, ASK, BID, bookSide, candlesFromPoints, windowStats, initialMarginBps, lotsFromShares, shortAddress, marketStatus, myOrders, orderProblem, positionViews, priceFromUsd, priceUsd, sharesOf, topOfBook,
  marketLimit, orderMargin, previewOrder, usdcAtoms,
  boardConfidenceLags, confidenceLabel, formatAge, indexInfo, marketNotices, reduceOnlyReason, reduceOnlyRefusal, staleHoldings, staleNotice, type IndexInfo,
  MAX_SHOWN_PRICE_AGE_SECONDS, shownPrice,
} from "./model";

const SCALE = 10_000; // one lot = 0.01 share; $76.84 per share = 768,400 atoms per lot
const alice = "AliceAliceAliceAliceAliceAliceAliceAliceAlic";
const bob = "BobBobBobBobBobBobBobBobBobBobBobBobBobBobBobBo";

const order = (price: bigint, quantity: bigint, owner: string, sequence: bigint) =>
  ({ slot: 0, side: 0, sequence, quantity, clientOrderId: 1n, owner, reserve: 0n, price }) as unknown as BookPage["orders"][number];
const page = (side: number, epoch: number, orders: BookPage["orders"]) => ({ side, page: 0, epoch, market: "m", orders }) as unknown as BookPage;
const slot = (price: bigint, extra: Partial<PriceSlot> = {}) =>
  ({ price, confidence: 0n, publishTime: 1_000n, initialMarginBps: 1000, maxLeverage: 10, maintenanceMarginBps: 500, bookEpoch: 3, ...extra }) as unknown as PriceSlot;
const position = (extra: Record<string, unknown>) =>
  ({ market: 1, flags: 0, bookEpoch: 3, openOrders: 0, base: 0n, entry: 0n, reservedMargin: 0n, ...extra });
const userWith = (collateral: bigint, positions: unknown[], creditedDeposits = 0n) =>
  ({ collateral, creditedDeposits, positions: [...positions, ...Array(8 - positions.length).fill(position({ market: NO_MARKET }))] }) as unknown as UserAccount;

describe("units", () => {
  it("turns dollars per share into ticked atoms and back", () => {
    expect(priceFromUsd(76.84, SCALE, 100n)).toBe(768_400n);
    expect(priceFromUsd(76.849, SCALE, 100n)).toBe(768_400n); // rounds down to the tick
    expect(priceUsd(768_400n, SCALE)).toBe(76.84);
    expect(priceFromUsd(0, SCALE, 100n)).toBeNull();
    expect(priceFromUsd(Number.NaN, SCALE, 100n)).toBeNull();
    expect(priceFromUsd(0.001, SCALE, 100n)).toBeNull(); // below one tick
  });

  it("rounds prices toward the safe side of the stated limit", () => {
    expect(priceFromUsd("76.849999999999", SCALE, 100n, BID)).toBe(768_400n);
    expect(priceFromUsd("76.840000000001", SCALE, 100n, ASK)).toBe(768_500n);
    expect(priceFromUsd("76.84", SCALE, 100n, ASK)).toBe(768_400n);
    expect(lotsFromShares("0.00999", SCALE, 1n)).toBeNull();
    expect(lotsFromShares("0.01999", SCALE, 1n)).toBe(1n);
  });

  it("keeps the IOC within each slippage preset for irregular ticks", () => {
    for (const [bps, bid, ask] of [[10, 12355n, 12335n], [50, 12405n, 12285n], [100, 12465n, 12225n]] as const) {
      expect(marketLimit(12345n, BID, 5n, bps)).toBe(bid);
      expect(marketLimit(12345n, ASK, 5n, bps)).toBe(ask);
    }
    expect(marketLimit(100n, ASK, 100n, 100)).toBe(100n);
    expect(marketLimit(100n, BID, 100n, 100)).toBe(100n);
    expect(marketLimit(undefined, BID, 100n, 100)).toBeNull();
    expect(marketLimit(100n, ASK, 3n, 10)).toBeNull();
    expect(marketLimit(100n, BID, 0n, 10)).toBeNull();
    for (const bps of [-10, 0.5, 101, Infinity]) expect(marketLimit(100n, BID, 1n, bps)).toBeNull();
    expect(marketLimit(2n ** 63n - 1n, BID, 1n, 100)).toBeNull();
  });

  it("parses USDC atoms exactly and rejects invalid or oversized fields", () => {
    expect(usdcAtoms("1.000001")).toBe(1_000_001n);
    expect(usdcAtoms(".1")).toBe(100_000n);
    expect(usdcAtoms("0.0000009")).toBeNull();
    for (const value of ["1e308", "9999999999999999999", "-1", "0", "NaN", "Infinity", ".", ""]) {
      expect(usdcAtoms(value)).toBeNull();
      expect(lotsFromShares(value, SCALE, 1n)).toBeNull();
      expect(priceFromUsd(value, SCALE, 1n)).toBeNull();
    }
    expect(lotsFromShares("1", SCALE, 0n)).toBeNull();
    expect(lotsFromShares("1", -1, 1n)).toBeNull();
    expect(priceFromUsd("1", SCALE, 0n)).toBeNull();
    expect(priceFromUsd("1", -1, 1n)).toBeNull();
  });

  it("turns shares into lots and back", () => {
    expect(lotsFromShares(1, SCALE, 1n)).toBe(100n);
    expect(lotsFromShares(0.25, SCALE, 1n)).toBe(25n);
    expect(lotsFromShares(0.001, SCALE, 1n)).toBeNull();
    expect(lotsFromShares(1.07, SCALE, 5n)).toBe(105n); // a multiple of the lot size
    expect(sharesOf(250n, SCALE)).toBe(2.5);
  });
});

describe("the board price on screen", () => {
  it("shows a post for 24 hours and no longer, whatever the market's mode", () => {
    expect(MAX_SHOWN_PRICE_AGE_SECONDS).toBe(86_400);
    const posted = slot(8_043_500n); // published at t = 1,000 s
    expect(shownPrice(posted, SCALE, 1_000)).toBe(804.35);
    expect(shownPrice(posted, SCALE, 1_000 + 86_399)).toBe(804.35);
    expect(shownPrice(posted, SCALE, 1_000 + 86_400)).toBeNull();
    expect(shownPrice(slot(0n), SCALE, 1_000)).toBeNull();
    expect(shownPrice(undefined, SCALE, 1_000)).toBeNull();
  });
});

describe("order book", () => {
  const pages = [
    page(BID, 3, [order(768_000n, 30n, bob, 4n), order(768_000n, 10n, alice, 6n), order(767_000n, 5n, bob, 5n)]),
    page(BID, 2, [order(999_000n, 99n, bob, 1n)]), // a voided epoch
    page(ASK, 3, [order(769_000n, 7n, bob, 8n), order(768_500n, 2n, alice, 9n)]),
  ];

  it("groups by price, best first, ignoring pages from another epoch", () => {
    const bids = bookSide(pages, BID, 3, alice);
    expect(bids.map((l) => [l.price, l.quantity, l.orders, l.mine])).toEqual([[768_000n, 40n, 2, 10n], [767_000n, 5n, 1, 0n]]);
    expect(bookSide(pages, ASK, 3).map((l) => l.price)).toEqual([768_500n, 769_000n]);
  });

  it("previews partial fills at maker prices inside the limit in each direction", () => {
    const asks = bookSide(pages, ASK, 3);
    expect(previewOrder(asks, BID, 769_000n, 12n, null)).toEqual({ filled: 9n, remaining: 3n, quote: 6_920_000n, error: null });
    expect(previewOrder(asks, BID, 768_900n, 12n, null)).toEqual({ filled: 2n, remaining: 10n, quote: 1_537_000n, error: null });
    expect(previewOrder(bookSide(pages, BID, 3), ASK, 768_000n, 42n, null)).toEqual({ filled: 40n, remaining: 2n, quote: 30_720_000n, error: null });
  });

  it("refuses a crossing post-only and rolls back earlier fills on self-trade", () => {
    const bids = bookSide(pages, BID, 3, alice);
    expect(previewOrder(bids, ASK, 768_000n, 1n, alice, true).error).toMatch(/post-only/);
    expect(previewOrder(bids, ASK, 768_100n, 1n, alice, true)).toEqual({ filled: 0n, remaining: 1n, quote: 0n, error: null });
    expect(previewOrder(bids, ASK, 768_000n, 30n, alice).filled).toBe(30n);
    expect(previewOrder(bids, ASK, 768_000n, 31n, alice)).toEqual({ filled: 0n, remaining: 31n, quote: 0n, error: expect.stringMatching(/own order/) });
  });

  it("uses FIFO across pages and stops after eight makers at one price", () => {
    const asks = bookSide([
      page(ASK, 3, [order(500n, 4n, alice, 9n)]),
      page(ASK, 3, Array.from({ length: 8 }, (_, i) => order(500n, 1n, bob, BigInt(i + 1)))),
    ], ASK, 3);
    expect(previewOrder(asks, BID, 500n, 10n, alice)).toEqual({ filled: 8n, remaining: 2n, quote: 4_000n, error: null });
  });

  it("reports the top of book", () => {
    const top = topOfBook(bookSide(pages, BID, 3), bookSide(pages, ASK, 3));
    expect(top).toEqual({ bid: 768_000n, ask: 768_500n, mid: 768_250n, spread: 500n });
    expect(topOfBook([], [])).toEqual({ bid: null, ask: null, mid: null, spread: null });
  });

  it("lists only the viewer's live orders in time order", () => {
    expect(myOrders(pages, 3, alice).map((o) => [o.side, o.price, o.sequence])).toEqual([[BID, 768_000n, 6n], [ASK, 768_500n, 9n]]);
    expect(myOrders(pages, 2, alice)).toEqual([]);
  });
});

describe("positions and account", () => {
  // Long 100 lots (1 share) bought at 768,400 per lot: the cost basis is 76,840,000 atoms.
  const long = position({ base: 100n, entry: 76_840_000n });
  const slots = new Map([[1, slot(770_000n)]]);

  it("marks a long to the index and takes the average from the cost basis", () => {
    const [view] = positionViews(userWith(1_000_000_000n, [long]), slots);
    expect(view).toMatchObject({ base: 100n, averagePrice: 768_400n, mark: 770_000n, pnl: 160_000n, notional: 77_000_000n, initialMargin: 7_700_000n });
  });

  it("marks a short the other way", () => {
    const short = position({ base: -100n, entry: -76_840_000n });
    expect(positionViews(userWith(0n, [short]), slots)[0].pnl).toBe(-160_000n);
  });

  it("drops empty slots and counts reserves only for the current book epoch", () => {
    const resting = position({ base: 0n, openOrders: 2, reservedMargin: 500n, bookEpoch: 3 });
    const old = position({ market: 2, base: 0n, openOrders: 1, reservedMargin: 900n, bookEpoch: 1 });
    const views = positionViews(userWith(10n, [resting, old]), new Map([[1, slot(1n)], [2, slot(1n)]]));
    expect(views.map((v) => [v.market, v.reserved])).toEqual([[1, 500n], [2, 0n]]);
  });

  it("estimates free collateral, never above collateral or below zero", () => {
    const summary = accountSummary(userWith(100_000_000n, [long]), null, null, slots);
    expect(summary).toMatchObject({ collateral: 100_000_000n, pnl: 160_000n, equity: 100_160_000n, margin: 7_700_000n, free: 92_460_000n });
    expect(accountSummary(userWith(5_000_000n, [long]), null, null, slots).free).toBe(0n);
    const up = new Map([[1, slot(900_000n)]]);
    expect(accountSummary(userWith(10_000_000n, [long]), null, null, up).free).toBe(10_000_000n); // profit cannot leave
  });

  it("shows a deposit the rollup has not credited yet and a withdrawal not yet paid", () => {
    const receipt = { depositedTotal: 500_000_000n, paidTotal: 100_000_000n } as unknown as Receipt;
    const ticket = { requestedTotal: 150_000_000n } as unknown as WithdrawTicket;
    const summary = accountSummary(userWith(0n, [], 200_000_000n), receipt, ticket, slots);
    expect(summary.pendingDeposit).toBe(300_000_000n);
    expect(summary.withdrawing).toBe(50_000_000n);
    expect(summary.paid).toBe(100_000_000n);
  });
});

describe("market status", () => {
  const fresh = slot(1n, { publishTime: 1_000n });
  it("is open with a fresh price, then reduce-only once the price is older than 10 s", () => {
    expect(marketStatus(0, 0, fresh, 1_005).state).toBe("open");
    expect(marketStatus(0, 0, fresh, 1_011).state).toBe("reduce-only");
  });
  it("reports halts, locks and a missing price", () => {
    expect(marketStatus(2, 0, fresh, 1_000).state).toBe("halted");
    expect(marketStatus(0, 1, fresh, 1_000).state).toBe("locked");
    expect(marketStatus(1, 0, fresh, 1_000).state).toBe("reduce-only");
    expect(marketStatus(0, 0, slot(0n), 1_000).state).toBe("no-price");
    expect(marketStatus(0, 0, undefined, 1_000).state).toBe("no-price");
  });
});

describe("order checks", () => {
  const base = { side: BID, price: 768_400n, quantity: 100n, mark: 768_400n, imrBps: 1000n, free: 100_000_000n, position: 0n, status: "open" as const };
  it("accepts an order the free collateral covers", () => {
    expect(orderProblem(base)).toBeNull(); // needs 7,684,000 atoms
  });
  it("refuses one it cannot cover, with the amount", () => {
    expect(orderProblem({ ...base, free: 1_000_000n })).toBe("Needs about $7.68 of free collateral.");
  });
  it("lets a reducing order through without margin, including in reduce-only", () => {
    expect(orderProblem({ ...base, side: ASK, position: 100n, free: 0n, status: "reduce-only" })).toBeNull();
    expect(orderProblem({ ...base, status: "reduce-only" })).toBe("Closed to new positions. Only an order that reduces a position you hold is accepted.");
  });
  it("checks oversize reductions, both ways, before any signed quantity is clipped", () => {
    for (const position of [-99n, 99n]) {
      const side = position < 0n ? BID : ASK;
      expect(orderProblem({ ...base, side, position, status: "reduce-only" })).toMatch(/exceeds your position/);
    }
    expect(orderProblem({ ...base, quantity: -1n })).toMatch(/size/);
    expect(orderProblem({ ...base, quantity: 2n ** 62n })).toMatch(/range/);
  });
  it("accounts for reversals, resting reserves and canceled IOC lots", () => {
    const short = { ...base, position: -40n, free: 0n };
    expect(orderProblem(short)).toMatch(/collateral/); // 40 short becomes 60 long
    expect(orderProblem({ ...short, filled: 80n })).toBeNull();
    expect(orderProblem({ ...short, filled: 0n, resting: 100n })).toMatch(/collateral/);
    expect(orderMargin({ ...base, filled: 5n })).toBe(384_200n);
    expect(orderMargin({ ...short, filled: 40n, resting: 60n })).toBe(1_536_800n);
  });
  it("asks for missing fields and refuses locked or halted markets", () => {
    expect(orderProblem({ ...base, status: "no-price" })).toBe("Waiting for an index price.");
    expect(orderProblem({ ...base, price: null })).toBe("Enter a price.");
    expect(orderProblem({ ...base, quantity: null })).toBe("Enter a size.");
    expect(orderProblem({ ...base, status: "locked" })).toMatch(/checkpoint/);
    expect(orderProblem({ ...base, status: "halted" })).toMatch(/halted/);
  });
});

describe("a reduce-only market", () => {
  const base = { side: BID, price: 768_400n, quantity: 100n, mark: 768_400n, imrBps: 1000n, free: 100_000_000n, position: 0n };
  const fresh = slot(768_400n, { publishTime: 1_000n });
  const refused = /^Closed to new positions/;
  // The form takes its state from the chain: the board's mode, or the age of the board's price.
  for (const [why, status] of [["the board's mode", marketStatus(1, 0, fresh, 1_005)], ["a stale price", marketStatus(0, 0, fresh, 1_011)]] as const) {
    it(`refuses to open or increase a position under ${why}`, () => {
      expect(status.state).toBe("reduce-only");
      expect(orderProblem({ ...base, status: status.state })).toMatch(refused); // open a long
      expect(orderProblem({ ...base, side: ASK, status: status.state })).toMatch(refused); // open a short
      expect(orderProblem({ ...base, position: 100n, status: status.state })).toMatch(refused); // add to a long
      expect(orderProblem({ ...base, side: ASK, position: -100n, status: status.state })).toMatch(refused); // add to a short
    });
    it(`still lets a position be reduced under ${why}, without margin`, () => {
      expect(orderProblem({ ...base, side: ASK, position: 100n, free: 0n, status: status.state })).toBeNull(); // close a long
      expect(orderProblem({ ...base, side: ASK, quantity: 40n, position: 100n, free: 0n, status: status.state })).toBeNull(); // part of it
      expect(orderProblem({ ...base, position: -100n, free: 0n, status: status.state })).toBeNull(); // close a short
      expect(orderProblem({ ...base, side: ASK, quantity: 101n, position: 100n, status: status.state })).toMatch(/exceeds your position/);
    });
  }
  it("tells the form before the book is consulted, and says nothing in an open market", () => {
    expect(reduceOnlyRefusal("reduce-only", BID, 0n)).toMatch(refused);
    expect(reduceOnlyRefusal("reduce-only", BID, -1n)).toBeNull();
    expect(reduceOnlyRefusal("reduce-only", ASK, 1n)).toBeNull();
    expect(reduceOnlyRefusal("reduce-only", ASK, -1n)).toMatch(refused);
    expect(reduceOnlyRefusal("open", BID, 0n)).toBeNull();
    expect(orderProblem({ ...base, status: "open" })).toBeNull();
  });
});

describe("what the terminal says about a market", () => {
  const info = (extra: Partial<IndexInfo> = {}): IndexInfo => ({ asOf: null, confidencePct: null, confidenceBasis: null, sources: null, pauseReason: null, ...extra });
  const posted = slot(1_000_000n, { publishTime: 1_000n });

  it("reads the board's mode and the age of its price", () => {
    expect(marketStatus(0, 0, posted, 1_004)).toEqual({ state: "open", label: "Open", byMode: false, ageS: 4, stale: false });
    expect(marketStatus(1, 0, posted, 1_004)).toEqual({ state: "reduce-only", label: "Reduce only", byMode: true, ageS: 4, stale: false });
    expect(marketStatus(0, 0, posted, 1_045)).toEqual({ state: "reduce-only", label: "Index price 45 s old: reduce only", byMode: false, ageS: 45, stale: true });
    expect(marketStatus(3, 0, posted, 1_004)).toMatchObject({ state: "halted", label: "Closed" });
    expect(marketStatus(0, 0, undefined, 1_004)).toMatchObject({ ageS: null, stale: false });
  });

  it("names the issuers' disagreement only when the index measures it above the program's 1% limit", () => {
    expect(reduceOnlyReason(info({ confidencePct: 12.44, confidenceBasis: "max deviation" }))).toBe("Closed to new positions: issuers disagree by 12.4%");
    expect(reduceOnlyReason(info({ confidencePct: 1.044, confidenceBasis: "max deviation" }))).toBe("Closed to new positions: issuers disagree by 1.04%");
    expect(reduceOnlyReason(info({ confidencePct: 0.6, confidenceBasis: "max deviation" }))).toBe("Closed to new positions by the operator");
    expect(reduceOnlyReason(info({ confidencePct: 5, confidenceBasis: "single-source floor" }))).toBe("Closed to new positions by the operator"); // a haircut is not a disagreement
    expect(reduceOnlyReason(null)).toBe("Closed to new positions by the operator"); // the index service did not answer
  });

  it("says a stale board slot is stale, how old it is, and that its holders cannot withdraw until it is fresh", () => {
    const stale = marketStatus(0, 0, posted, 1_045);
    expect(staleNotice(stale, null)).toBe("Stale index price: the keeper last posted it 45 s ago (limit 10 s), so this market takes no new positions. Accounts holding a position in it cannot withdraw until a fresh price is posted, and cannot open positions or be liquidated either.");
    expect(staleNotice(marketStatus(0, 0, posted, 1_000 + 3 * 3_600), info({ pauseReason: "Issuers disagree by 12.4% (limit 1.0%)" })))
      .toContain("posted it 3 h ago (limit 10 s), so this market takes no new positions. The index service reports: Issuers disagree by 12.4% (limit 1.0%). Accounts holding");
    expect(staleNotice(marketStatus(0, 0, posted, 1_010), null)).toBeNull(); // exactly at the limit is fresh
    expect(staleNotice(marketStatus(0, 0, undefined, 9_999), null)).toBeNull(); // nothing posted yet is not stale
  });

  it("lists a reduce-only mode and a stale price as separate notices", () => {
    const disagree = info({ confidencePct: 12.4, confidenceBasis: "max deviation" });
    expect(marketNotices(marketStatus(0, 0, posted, 1_004), disagree)).toEqual([]);
    expect(marketNotices(marketStatus(1, 0, posted, 1_004), disagree)).toEqual(["Closed to new positions: issuers disagree by 12.4%. An order that reduces a position you hold is still accepted."]);
    const both = marketNotices(marketStatus(1, 0, posted, 1_045), disagree);
    expect(both).toHaveLength(2);
    expect(both[1]).toMatch(/^Stale index price/);
    expect(marketNotices(marketStatus(2, 0, posted, 1_004), null)).toEqual(["This market is halted: it takes no orders."]);
    expect(marketNotices(marketStatus(3, 0, posted, 1_004), null)).toEqual(["This market is closed: its order books were removed."]);
  });

  it("finds the stale markets that freeze an account: only those it holds a position in", () => {
    const slots = new Map([[1, slot(1n, { publishTime: 1_000n })], [2, slot(1n, { publishTime: 900n })], [3, slot(1n, { publishTime: 900n })]]);
    const views = positionViews(userWith(0n, [position({ market: 1, base: 5n }), position({ market: 2, base: -5n }), position({ market: 3, base: 0n, openOrders: 1 })]), slots);
    expect(staleHoldings(views, slots, 1_005)).toEqual([2]);
    expect(staleHoldings(views, slots, 1_011)).toEqual([1, 2]);
  });

  it("labels the board's confidence with what it measures, and one issuer's 0.5% as a policy haircut", () => {
    const half = slot(1_000_000n, { confidence: 5_000n });
    const fresh = marketStatus(0, 0, half, 1_004);
    expect(confidenceLabel(half, info({ confidenceBasis: "single-source floor", sources: 1 }), fresh)).toBe("±0.50% · policy haircut, one issuer");
    expect(confidenceLabel(slot(1_000_000n, { confidence: 1_300n }), info({ confidenceBasis: "max deviation", sources: 5 }), fresh)).toBe("±0.13% · largest issuer gap, 5 issuers");
    expect(confidenceLabel(half, null, fresh)).toBe("±0.50% · as posted by the keeper");
  });

  // OpenAI on 14 Dec 2026: the board still held the 0.90% posted before the index stopped capping its confidence.
  const capped = slot(1_000_000n, { confidence: 9_000n });
  const apart = info({ confidencePct: 26.267, confidenceBasis: "max deviation", sources: 5, pauseReason: "Issuers disagree by 26.3% (limit 1.0%)" });
  const agreeing = info({ confidencePct: 0.9, confidenceBasis: "max deviation", sources: 5 });

  it("keeps the confidence line as it was while the board's price is fresh and the index is tradable", () => {
    expect(confidenceLabel(capped, agreeing, marketStatus(0, 0, capped, 1_010))).toBe("±0.90% · largest issuer gap, 5 issuers"); // 10 s is still fresh
    expect(confidenceLabel(capped, agreeing, marketStatus(1, 0, capped, 1_004))).toBe("±0.90% · largest issuer gap, 5 issuers"); // a mode alone changes nothing
    expect(boardConfidenceLags(marketStatus(0, 0, capped, 1_010), agreeing)).toBe(false);
  });

  it("never passes a stale board's confidence off as the issuers' current gap", () => {
    const old = marketStatus(1, 0, capped, 1_000 + 8 * 60 + 5);
    expect(confidenceLabel(capped, apart, old)).toBe("±26.3% at the index service (largest issuer gap, 5 issuers) · board last posted ±0.90%, 8 min ago");
    // The index calls the market not tradable before the slot's 10 s run out: the board's figure is already history.
    expect(confidenceLabel(capped, apart, marketStatus(0, 0, capped, 1_004))).toBe("±26.3% at the index service (largest issuer gap, 5 issuers) · board last posted ±0.90%, 4 s ago");
    // Stale because the keeper stopped, while the issuers agree.
    expect(confidenceLabel(capped, agreeing, marketStatus(0, 0, capped, 1_011))).toBe("±0.90% at the index service (largest issuer gap, 5 issuers) · board last posted ±0.90%, 11 s ago");
    expect(confidenceLabel(capped, info({ confidencePct: 0.5, confidenceBasis: "single-source floor", sources: 1 }), marketStatus(0, 0, capped, 1_045)))
      .toBe("±0.50% at the index service (policy haircut, one issuer) · board last posted ±0.90%, 45 s ago");
    // No answer from the index service: only what the board holds, and how old it is.
    expect(confidenceLabel(capped, null, marketStatus(0, 0, capped, 1_045))).toBe("board last posted ±0.90%, 45 s ago");
    expect(confidenceLabel(capped, info({ pauseReason: "Index degraded (no price)" }), marketStatus(0, 0, capped, 1_004))).toBe("board last posted ±0.90%, 4 s ago");
    expect(boardConfidenceLags(old, null)).toBe(true);
  });

  it("reads the index service's row, leaving what an older deployment lacks as unknown", () => {
    expect(indexInfo({ asOf: 1_797_244_182, confidencePct: 12.4, confidenceBasis: "max deviation", sources: 5, pauseReason: "Issuers disagree by 12.4% (limit 1.0%)" }))
      .toEqual({ asOf: 1_797_244_182, confidencePct: 12.4, confidenceBasis: "max deviation", sources: 5, pauseReason: "Issuers disagree by 12.4% (limit 1.0%)" });
    expect(indexInfo({ asOf: 1_797_244_182, confidence: 7.2, pauseReason: null })).toEqual({ asOf: 1_797_244_182, confidencePct: null, confidenceBasis: null, sources: null, pauseReason: null });
  });

  it("writes ages in the largest unit that still says how old", () => {
    expect([0, 45, 119, 120, 7_199, 7_200, 172_799, 172_800].map(formatAge)).toEqual(["0 s", "45 s", "119 s", "2 min", "119 min", "2 h", "47 h", "2 d"]);
  });
});

describe("initial margin rate", () => {
  // The rates the devnet program charged on Dec 8 2026: SpaceX 20%, Tesla 12.5%, Anthropic 10%.
  it("grows with the index confidence, as the program does", () => {
    expect(initialMarginBps(slot(1_000_000n, { confidence: 5_000n }))).toBe(2000n); // 0.5% -> 5x
    expect(initialMarginBps(slot(1_000_000n, { confidence: 2_000n }))).toBe(1250n); // 0.2% -> 8x
    expect(initialMarginBps(slot(1_000_000n, { confidence: 0n }))).toBe(1000n);
  });
  it("never goes below the market's own rate and bottoms out at 1x", () => {
    expect(initialMarginBps(slot(1_000_000n, { initialMarginBps: 3000 }))).toBe(3000n);
    expect(initialMarginBps(slot(1_000_000n, { confidence: 50_000n }))).toBe(10_000n); // 5% is capped at 1%: 1x
    expect(initialMarginBps(slot(0n))).toBe(10_000n);
  });
  it("charges a position at that rate", () => {
    const long = position({ base: 100n, entry: 76_840_000n });
    const wide = new Map([[1, slot(770_000n, { confidence: 3_850n })]]); // 0.5% of the price
    expect(positionViews(userWith(0n, [long]), wide)[0].initialMargin).toBe(15_400_000n); // 20% of 77,000,000
  });
});

describe("small helpers", () => {
  it("shows no positions without an account", () => {
    expect(positionViews(null, new Map())).toEqual([]);
  });
  it("shortens an address to its first and last four characters", () => {
    expect(shortAddress("BVX6PY3KWr9W3tdfjFbagugwt5gpSZVTJeWK3zvLsWGg")).toBe("BVX6…sWGg");
  });
});

describe("edge cases the mutation run found untested", () => {
  it("rejects a size that is not a number", () => {
    expect(lotsFromShares(Number.NaN, SCALE, 1n)).toBeNull();
    expect(lotsFromShares(Number.POSITIVE_INFINITY, SCALE, 1n)).toBeNull();
  });
  it("lists my orders oldest first across both sides", () => {
    const pages = [page(BID, 3, [order(760_000n, 5n, alice, 9n)]), page(ASK, 3, [order(770_000n, 5n, alice, 4n)])];
    expect(myOrders(pages, 3, alice).map((o) => [o.sequence, o.side])).toEqual([[4n, ASK], [9n, BID]]);
  });
  it("carries the open order count of a position", () => {
    const views = positionViews(userWith(0n, [position({ base: 0n, entry: 0n, openOrders: 2 })]), new Map([[1, slot(770_000n)]]));
    expect(views[0].openOrders).toBe(2);
  });
});

describe("index history", () => {
  const points = [{ t: 60, price: 10 }, { t: 120, price: 12 }, { t: 150, price: 11 }, { t: 185, price: 9 }];
  it("buckets samples into candles that open at the previous close", () => {
    expect(candlesFromPoints(points, 60)).toEqual([
      { t: 60, o: 10, h: 10, l: 10, c: 10 },
      { t: 120, o: 10, h: 12, l: 10, c: 11 },
      { t: 180, o: 11, h: 11, l: 9, c: 9 },
    ]);
    expect(candlesFromPoints(points, 300)).toEqual([{ t: 0, o: 10, h: 12, l: 9, c: 9 }]);
    expect(candlesFromPoints([], 60)).toEqual([]);
  });
  it("reports the high, low and change of the trailing window, and the hours it covers", () => {
    expect(windowStats(points)).toEqual({ high: 12, low: 9, change: -1, changePct: -10, hours: 1 });
    // Only samples inside the window count: the last 70 s here.
    expect(windowStats(points, 70)).toMatchObject({ high: 12, low: 9, change: -3 });
    const day = [{ t: 0, price: 5 }, { t: 7_200, price: 6 }, { t: 90_000, price: 8 }];
    expect(windowStats(day)).toEqual({ high: 8, low: 6, change: 2, changePct: (2 / 6) * 100, hours: 23 });
    expect(windowStats([{ t: 1, price: 5 }])).toBeNull();
  });
});
