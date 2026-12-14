// Reads the v2 price board (the program's `PriceBoard`, programs/equinox-v2/src/state.rs)
// from the MagicBlock rollup: the price the /v2 exchange trades on. A keeper
// posts it from this index, so its publish time is the keeper's, not the issuers'.

export type BoardConfig = {
  rollupRpc: string;
  /** Address of the price board account. */
  board: string;
  /** Price atoms per 1.0 (keeper-v2's `scale`). */
  priceScale: number;
  /** Company symbol (e.g. SPACEX-PERP) to its slot on the board. */
  markets: Record<string, number>;
};
export type BoardSlot = { price: number; confidence: number; publishedAt: number; sequence: number; mode: number };
/** The slots as last read, and when. */
export type BoardRead = { slots: BoardSlot[]; readAt: number };

const DISCRIMINATOR = "EQ2PRICE";
const HEADER = 16;
const SLOT = 56;
// Checked against clients/equinox-v2/fixtures/v2.json (layouts.PriceSlot) in test/board.test.ts.
const OFFSET = { price: 0, confidence: 8, publishTime: 16, sequence: 24, mode: 38 } as const;
/** The program takes no new position on a price older than this (risk.rs, MAX_PRICE_AGE). */
export const MAX_PRICE_AGE_S = 10;
/** A read older than this is no reading: better no board than an old one blamed on the keeper. */
const MAX_READ_AGE_S = 10;
// state.rs MODE_*: halted takes no orders; closed means the books are gone and the market waits to be removed.
const MODES = ["active", "reduce-only", "halted", "closed"];

/** Every whole slot in the account, or null when it is not a price board. */
export function decodeBoard(bytes: Uint8Array, priceScale: number): BoardSlot[] | null {
  if (bytes.length < HEADER + SLOT || new TextDecoder().decode(bytes.subarray(0, 8)) !== DISCRIMINATOR) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: Math.floor((bytes.length - HEADER) / SLOT) }, (_, i) => {
    const o = HEADER + i * SLOT;
    return {
      price: Number(view.getBigInt64(o + OFFSET.price, true)) / priceScale,
      confidence: Number(view.getBigUint64(o + OFFSET.confidence, true)) / priceScale,
      publishedAt: Number(view.getBigInt64(o + OFFSET.publishTime, true)),
      sequence: Number(view.getBigUint64(o + OFFSET.sequence, true)),
      mode: bytes[o + OFFSET.mode],
    };
  });
}

/** One `getAccountInfo`. Null when the account is missing or not a board; throws when the RPC fails. */
export async function readBoard(config: BoardConfig, fetch = globalThis.fetch): Promise<BoardSlot[] | null> {
  const response = await fetch(config.rollupRpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [config.board, { encoding: "base64", commitment: "confirmed" }] }),
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) throw new Error(`getAccountInfo: HTTP ${response.status}`);
  const body = (await response.json()) as { result?: { value?: { data?: [string, string] } | null }; error?: { message: string } };
  if (body.error) throw new Error(`getAccountInfo: ${body.error.message}`);
  const data = body.result?.value?.data?.[0];
  return data ? decodeBoard(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), config.priceScale) : null;
}

export type BoardView = {
  price: number; confidence: number;
  /** When the keeper posted it, and how long ago that was at `now`. */
  publishedAt: number; ageS: number;
  /** Past the program's maximum price age. */
  stale: boolean;
  sequence: number;
  mode: string;
  /** Board over index, percent. */
  diffPct: number | null;
  account: string; explorer: string;
};

/** A market's slot beside its index at `now`; null when the board is unread, the read is old or the slot holds no price. */
export function boardView(config: BoardConfig | null, read: BoardRead | null, symbol: string, indexPrice: number | null, now: number): BoardView | null {
  if (!config || !read || now - read.readAt > MAX_READ_AGE_S) return null;
  const index = config.markets[symbol];
  const slot = index == null ? undefined : read.slots[index];
  if (!slot || !(slot.price > 0)) return null;
  const ageS = Math.max(0, now - slot.publishedAt);
  return {
    price: slot.price, confidence: slot.confidence, publishedAt: slot.publishedAt, ageS, stale: ageS > MAX_PRICE_AGE_S,
    sequence: slot.sequence, mode: MODES[slot.mode] ?? `unknown (${slot.mode})`,
    diffPct: indexPrice ? (slot.price / indexPrice - 1) * 100 : null,
    account: config.board,
    explorer: `https://explorer.solana.com/address/${config.board}?cluster=custom&customUrl=${encodeURIComponent(config.rollupRpc)}`,
  };
}
