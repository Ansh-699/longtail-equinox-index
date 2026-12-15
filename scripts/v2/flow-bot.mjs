// A devnet flow bot, next to quote-bot.mjs: one operator test wallet keeps a
// ladder of post-only orders outside the quote bot's spread, and other
// operator test wallets take liquidity with small IOC orders at random
// intervals, so the book has depth and the tape has trades. Every order and
// every fill is between operator test wallets. Takers lean back toward flat,
// so their positions stay small.
//
//   node scripts/v2/flow-bot.mjs --maker <keypair> --takers <k1,k2,...> [--markets file]
//     [--levels 60,90,130,180] [--notional 60] [--every 6] [--max-lots 300] [--send]
import { accountBytes, banner, loadJson, loadSigner, options, rpcFor, send, v2 } from "./lib.mjs";

const o = options({ markets: "deploy/vm/quote-bot-markets.json", levels: "60,90,130,180", notional: "60", every: "6", "max-lots": "300" });
banner(o, "equinox-v2 flow bot");
const maker = await loadSigner(o.get("maker") ?? (() => { throw new Error("--maker <keypair> is required"); })());
const takers = await Promise.all((o.get("takers") ?? "").split(",").filter(Boolean).map(loadSigner));
const er = rpcFor(o.er);
const markets = loadJson(o.markets);
const levels = o.levels.split(",").map(BigInt);
const notional = BigInt(Math.round(Number(o.notional) * 1e6));
const maxLots = BigInt(o["max-lots"]);
const BPS = 10_000n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];

async function book(m) {
  const market = v2.decodeMarket((await accountBytes(er, await v2.marketPda(m.index))).data);
  const pages = [];
  for (const side of [v2.BID, v2.ASK]) for (let p = 0; p < v2.BOOK_PAGES_PER_SIDE; p++) {
    const account = await accountBytes(er, await v2.bookPagePda(m.index, side, p));
    if (account) pages.push(v2.decodeBookPage(account.data));
  }
  return pages.filter((p) => p.epoch === market.bookEpoch).flatMap((p) => p.orders.map((x) => ({ ...x, side: p.side })));
}

const indexPrice = async (m) => (v2.decodePriceBoard((await accountBytes(er, await v2.priceBoardPda())).data)).slots[m.index].price;

// Ladder: level i sits levels[i] bps from the index with (i + 1) x notional, so depth grows away from the touch.
async function ladder(m) {
  const index = await indexPrice(m);
  if (index <= 0n) return;
  const tick = BigInt(m.tick);
  const mine = (await book(m)).filter((x) => x.owner === maker.address);
  for (const side of [v2.BID, v2.ASK]) {
    const want = levels.map((bps, i) => {
      const raw = side === v2.BID ? (index * (BPS - bps)) / BPS / tick * tick : ((index * (BPS + bps)) / BPS + tick - 1n) / tick * tick;
      const lots = (notional * BigInt(i + 1)) / index || 1n;
      return { price: raw, lots };
    });
    const resting = mine.filter((x) => x.side === side);
    // Fresh while every level is still within a quarter of the gap to the next level.
    const tolerance = (levels[1] ?? levels[0]) - levels[0] || levels[0];
    const fresh = resting.length === want.length && want.every((w) => resting.some((x) => ((x.price > w.price ? x.price - w.price : w.price - x.price) * BPS) / w.price * 4n <= tolerance));
    if (fresh) continue;
    const ixs = [];
    for (const x of resting) ixs.push(await v2.ix.cancelOrder({ signer: maker.address, index: m.index, side, sequence: x.sequence, price: x.price }));
    for (const w of want) ixs.push(await v2.ix.placeOrder({ signer: maker.address, index: m.index, side, kind: v2.ORDER_POST_ONLY, stp: v2.STP_ABORT, price: w.price, quantity: w.lots, clientOrderId: BigInt(Date.now()) }));
    // Cancels first, then places, in chunks small enough for one transaction.
    for (let i = 0; i < ixs.length; i += 4) {
      try {
        await send(o, er, `${m.symbol} ladder ${side === v2.BID ? "bids" : "asks"} ${i / 4 + 1}`, ixs.slice(i, i + 4), maker);
      } catch (e) {
        console.log(`${m.symbol} ladder: ${String(e.message).split("\n")[0]}`);
      }
    }
  }
}

async function position(signer, index) {
  const acc = await accountBytes(er, await v2.userPda(signer.address));
  return acc ? (v2.decodeUserAccount(acc.data).positions.find((p) => p.market === index)?.base ?? 0n) : 0n;
}

// One taker IOC: 0.2..1.2 shares, or one time in five a 1.5..3 share sweep through a few levels (a lot is 0.01 share), side leaning back toward flat, priced 1% through the index so it crosses the touch.
async function take() {
  if (!takers.length) return;
  const m = pick(markets);
  const taker = pick(takers);
  const index = await indexPrice(m);
  if (index <= 0n) return;
  const base = await position(taker, m.index);
  const lots = BigInt(Math.random() < 0.2 ? 150 + Math.floor(Math.random() * 151) : 20 + Math.floor(Math.random() * 101));
  const lean = Number(base) / Number(maxLots); // -1..1
  const side = base >= maxLots ? v2.ASK : base <= -maxLots ? v2.BID : Math.random() < 0.5 - lean / 2 ? v2.BID : v2.ASK;
  const tick = BigInt(m.tick);
  const price = side === v2.BID ? ((index * (BPS + 100n)) / BPS / tick) * tick : ((index * (BPS - 100n)) / BPS / tick) * tick;
  try {
    await send(o, er, `${m.symbol} ${taker.address.slice(0, 4)} ${side === v2.BID ? "buys" : "sells"} ${lots}`, [
      await v2.ix.placeOrder({ signer: taker.address, index: m.index, side, kind: v2.ORDER_IOC, stp: v2.STP_DECREMENT_TAKE, price, quantity: lots, clientOrderId: BigInt(Date.now()) }),
    ], taker);
  } catch (e) {
    console.log(`${m.symbol} take: ${String(e.message).split("\n")[0]}`);
  }
}

let lastLadder = 0;
do {
  if (Date.now() - lastLadder > 10_000) {
    for (const m of markets) await ladder(m).catch((e) => console.log(`${m.symbol} ladder: ${String(e.message).split("\n")[0]}`));
    lastLadder = Date.now();
  }
  await take().catch((e) => console.log(`take: ${String(e.message).split("\n")[0]}`));
  if (o.send) await sleep((Number(o.every) * (0.5 + Math.random())) * 1000);
} while (o.send);
