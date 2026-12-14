// Flattens one wallet: cancels every order it has resting, then closes each
// open position with IOC orders that can only reduce it (the quantity is the
// position, an IOC never rests), priced through the best opposite quote by
// --slippage-bps. It repeats up to 10 rounds, 3 s apart, because one order
// takes a bounded number of fills and the book may refill. Everything is in
// the rollup, so it costs the wallet nothing; a flat account stops being
// written (and paid for) at every checkpoint.
//
//   node scripts/v2/flatten.mjs --keypair <k> [--slippage-bps 100] [--markets file] [--send]
//   node scripts/v2/flatten.mjs --owner <address>      # dry run, no key read
//
// Without --keypair or --owner it only prints this usage; no key file is
// read unless --keypair (or KEYPAIR) names one. A dry run prints the first
// round it would send. It exits 1 when a position is still open at the end.
import { address } from "@solana/kit";
import { accountBytes, banner, loadJson, loadSigner, options, rpcFor, send, v2 } from "./lib.mjs";

const ROUNDS = 10;
const PAUSE_MS = 3_000;
const BPS = 10_000n;

const o = options({ "slippage-bps": "100", markets: "scripts/v2/markets.devnet.json" });
const keypair = o.get("keypair") ?? process.env.KEYPAIR;
const named = o.get("owner");
if (!keypair && !named) {
  console.log("usage: flatten.mjs --keypair <k> [--slippage-bps 100] [--markets file] [--send]   (or --owner <address> for a dry run)");
  process.exit(0);
}
if (o.send && !keypair) throw new Error("--send needs --keypair: orders are signed by the wallet they belong to");
const slippage = BigInt(o["slippage-bps"]);
if (slippage < 0n || slippage >= BPS) throw new Error("--slippage-bps must be from 0 to 9999");
banner(o, "equinox-v2 flatten");

const er = rpcFor(o.er);
const signer = keypair ? await loadSigner(keypair.replace(/^~/, process.env.HOME ?? "~")) : null;
const owner = signer ? signer.address : address(named);
if (signer && named && named !== owner) throw new Error(`--owner ${named} is not the key in --keypair (${owner})`);

let symbols = {};
try {
  symbols = Object.fromEntries(loadJson(o.markets).map((m) => [m.index, m.symbol]));
} catch {
  // Labels only.
}
const name = (index) => symbols[index] ?? `market ${index}`;
const link = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=${encodeURIComponent(o.er)}`;

async function accounts(addresses) {
  const { value } = await er.getMultipleAccounts(addresses, { encoding: "base64" }).send();
  return value.map((a) => (a ? new Uint8Array(Buffer.from(a.data[0], "base64")) : null));
}

/** The wallet's account, and per open market its state and the live orders of both sides. */
async function read() {
  const config = await accountBytes(er, await v2.exchangePda());
  const account = await accountBytes(er, await v2.userPda(owner));
  if (!config) throw new Error(`no exchange on ${o.er}`);
  if (!account) throw new Error(`${owner} has no account in the rollup`);
  const exchange = v2.decodeExchange(config.data);
  const markets = new Map();
  for (let index = 0; index < exchange.marketCount; index++) {
    if (v2.isClosed(exchange, index)) continue;
    const pages = [];
    for (const side of [v2.BID, v2.ASK]) for (let p = 0; p < v2.BOOK_PAGES_PER_SIDE; p++) pages.push(await v2.bookPagePda(index, side, p));
    const [marketBytes, ...pageBytes] = await accounts([await v2.marketPda(index), ...pages]);
    if (!marketBytes) continue;
    const market = v2.decodeMarket(marketBytes);
    const orders = pageBytes
      .filter(Boolean)
      .map((b) => v2.decodeBookPage(b))
      .filter((p) => p.epoch === market.bookEpoch)
      .flatMap((p) => p.orders.map((x) => ({ ...x, side: p.side })));
    markets.set(index, { market, orders });
  }
  return { user: v2.decodeUserAccount(account.data), markets };
}

const open = (user) => user.positions.filter((p) => p.market !== v2.NO_MARKET && p.base !== 0n);
function show(title, { user, markets }) {
  console.log(`${title}: collateral ${user.collateral}`);
  const mine = [...markets].flatMap(([index, m]) => m.orders.filter((x) => x.owner === owner).map((x) => ({ index, ...x })));
  for (const p of open(user)) console.log(`  ${name(p.market)}: ${p.base > 0n ? "long" : "short"} ${p.base < 0n ? -p.base : p.base} lots, entry ${p.entry}`);
  if (open(user).length === 0) console.log("  no open position");
  console.log(`  ${mine.length} resting order(s)${mine.length ? `: ${mine.map((x) => `${name(x.index)} ${x.side === v2.BID ? "bid" : "ask"} ${x.price} x ${x.quantity}`).join(", ")}` : ""}`);
  return mine;
}

/** Sends, prints the explorer link, and reports a refusal instead of stopping the run. */
async function attempt(label, instructions) {
  try {
    const sent = await send(o, er, label, instructions, signer);
    if (sent) console.log(`  ${link(sent.signature)}`);
    return true;
  } catch (error) {
    const known = v2.programError(String(error.message));
    console.log(`  ${label} refused: ${known ? `${known.name} (${known.message})` : String(error.message).split("\n")[0]}`);
    return false;
  }
}

// 1. Cancel every resting order of this wallet, a few per transaction.
let state = await read();
const mine = show("before", state);
for (const index of new Set(mine.map((x) => x.index))) {
  const own = mine.filter((x) => x.index === index);
  for (let i = 0; i < own.length; i += 4) {
    const batch = own.slice(i, i + 4);
    const instructions = await Promise.all(batch.map((x) => v2.ix.cancelOrder({ signer: owner, index, side: x.side, sequence: x.sequence, price: x.price })));
    await attempt(`CancelOrder ${name(index)} x ${batch.length}`, instructions);
  }
}

// 2. Close what is open against the best opposite quote, round by round.
for (let round = 1; round <= ROUNDS; round++) {
  if (round > 1 || mine.length) state = await read();
  const positions = open(state.user);
  if (positions.length === 0) break;
  console.log(`round ${round} of ${ROUNDS}`);
  for (const p of positions) {
    const m = state.markets.get(p.market);
    if (!m) {
      console.log(`  ${name(p.market)}: the market is closed; its slot settles at the next checkpoint`);
      continue;
    }
    const long = p.base > 0n;
    // A long sells into the bids, a short buys from the asks; own orders are gone or skipped.
    const quotes = m.orders.filter((x) => x.side === (long ? v2.BID : v2.ASK) && x.owner !== owner).map((x) => x.price);
    if (quotes.length === 0) {
      console.log(`  ${name(p.market)}: no ${long ? "bid" : "ask"} to close against`);
      continue;
    }
    const best = quotes.reduce((a, b) => (long ? (a > b ? a : b) : a < b ? a : b));
    const tick = m.market.tickSize;
    const through = long ? ((best * (BPS - slippage)) / BPS / tick) * tick : (((best * (BPS + slippage)) / BPS + tick - 1n) / tick) * tick;
    const price = through > 0n ? through : tick;
    const quantity = long ? p.base : -p.base;
    await attempt(`PlaceOrder ${name(p.market)} IOC ${long ? "sell" : "buy"} ${quantity} lots at ${price} (best ${long ? "bid" : "ask"} ${best})`, [
      await v2.ix.placeOrder({
        signer: owner, index: p.market, side: long ? v2.ASK : v2.BID, kind: v2.ORDER_IOC, stp: v2.STP_CANCEL_PROVIDE,
        price, quantity, clientOrderId: BigInt(Date.now()),
      }),
    ]);
  }
  if (!o.send) break;
  if (round < ROUNDS) await new Promise((r) => setTimeout(r, PAUSE_MS));
}

if (o.send) state = await read();
show(o.send ? "after" : "after (dry run: nothing was sent)", state);
if (o.send && open(state.user).length > 0) {
  console.log(`still open after ${ROUNDS} rounds: run it again once the book has quotes on the other side`);
  process.exit(1);
}
