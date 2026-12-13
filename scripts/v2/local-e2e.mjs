// End-to-end run against a local base validator and a local MagicBlock
// ephemeral validator, both started as in docs/v2/runbook.md ("Local
// rollup"). Everything is local: fresh keys, local airdrops, a fresh mint.
// Prints each step's latency and fee and writes them to --out.
//
//   node scripts/v2/local-e2e.mjs --send [--out /tmp/equinox-v2-e2e.json]
import { writeFileSync } from "node:fs";
import { address, generateKeyPairSigner, lamports } from "@solana/kit";
import { Keeper, configFromEnv } from "../../services/keeper-v2/src/keeper.ts";
import { deriveRentPda, lamportsDelegatedTransferIx } from "@magicblock-labs/ephemeral-rollups-kit";
import { getCreateAccountInstruction, getTransferSolInstruction } from "@solana-program/system";
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { accountBytes, banner, options, rpcFor, send as sendTx, v2 } from "./lib.mjs";

const o = options({ out: "/tmp/equinox-v2-e2e.json" });
o.l1 = o.get("l1") ?? "http://127.0.0.1:8899";
o.er = o.get("er") ?? "http://127.0.0.1:7799";
o.validator = o.validator ?? "mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev";
banner(o, "equinox-v2 local end-to-end");
if (!o.send) {
  console.log("needs --send: it only ever talks to the local validators above");
  process.exit(0);
}
if (![o.l1, o.er].every(url => /^http:\/\/(127\.0\.0\.1|localhost):[0-9]+\/?$/.test(url))) throw new Error("local-e2e only runs against local validators");

const [l1, er] = [rpcFor(o.l1), rpcFor(o.er)];
const rollup = { validator: address(o.validator) };
if ((await er.getIdentity().send()).identity !== rollup.validator) throw new Error("Wrong rollup validator");
const steps = [];
async function step(name, rpc, instructions, payer, extra) {
  const where = rpc === l1 ? "L1" : "ER";
  const r = await sendTx(o, rpc, `${where} ${name}`, instructions, payer, extra);
  steps.push({ step: name, where, ms: r.ms, fee: r.fee, signature: r.signature });
  writeFileSync(o.out, JSON.stringify({ l1: o.l1, er: o.er, steps }, null, 2));
  return r;
}
async function funded() {
  const signer = await generateKeyPairSigner();
  const sig = await l1.requestAirdrop(signer.address, lamports(100_000_000_000n)).send();
  for (let i = 0; i < 100; i++) {
    const { value } = await l1.getSignatureStatuses([sig]).send();
    if (value[0]?.confirmationStatus) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return signer;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, timeoutMs = 30_000) {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return { value, ms: Date.now() - started };
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await wait(200);
  }
}

const admin = await funded();
const mint = await generateKeyPairSigner();
const rent = await l1.getMinimumBalanceForRentExemption(82n).send();
await step("CreateMint", l1, [
  getCreateAccountInstruction({ payer: admin, newAccount: mint, lamports: rent, space: 82n, programAddress: TOKEN_PROGRAM_ADDRESS }),
  getInitializeMint2Instruction({ mint: mint.address, decimals: 6, mintAuthority: admin.address }),
], admin, [mint]);

const fees = { takerFeeBps: 10, makerFeeBps: 5 };
await step("InitExchange", l1, [await v2.ix.initExchange({ admin: admin.address, mint: mint.address, ...fees, validator: rollup.validator })], admin);
await step("InitSingletons (delegates 2)", l1, [await v2.ix.initSingletons({ admin: admin.address, rollup })], admin);
await step("SetRoles", l1, [await v2.ix.setRoles({
  admin: admin.address, newAdmin: v2.ZERO_ADDRESS, guardian: v2.ZERO_ADDRESS, reporters: [admin.address, v2.ZERO_ADDRESS], keeper: admin.address, ...fees,
})], admin);
const market = { index: 0, tick: 100n, lot: 1n, imrBps: 1000, mmrBps: 500, maxLeverage: 10, maxOpenInterest: 0n };
await step("ListMarket (delegates 1)", l1, [await v2.ix.listMarket({ admin: admin.address, rollup, ...market })], admin);

const traders = [];
for (const name of ["alice", "bob"]) {
  const t = await funded();
  const ata = await v2.ataPda(t.address, mint.address);
  await step(`${name} ATA + mint 1000 USDC`, l1, [
    getCreateAssociatedTokenIdempotentInstruction({ payer: t, ata, owner: t.address, mint: mint.address }),
    getMintToInstruction({ mint: mint.address, token: ata, mintAuthority: admin, amount: 1_000_000_000n }),
  ], t, [admin]);
  await step(`${name} OpenAccount (delegates 2)`, l1, [await v2.ix.openAccount({ owner: t.address, rollup })], t);
  await step(`${name} Deposit`, l1, [await v2.ix.deposit({ owner: t.address, mint: mint.address, amount: 500_000_000n })], t);
  traders.push(t);
}
const [alice, bob] = traders;

// The rollup clones delegated accounts on first use.
const marketPda = await v2.marketPda(0);
const seen = await until("the market in the rollup", async () => (await accountBytes(er, marketPda))?.owner === v2.PROGRAM_ID);
steps.push({ step: "market visible in the rollup", where: "ER", ms: seen.ms });

for (const side of [v2.BID, v2.ASK]) {
  for (let page = 0; page < v2.BOOK_PAGES_PER_SIDE; page++) {
    await step(`CreateBook page ${side}/${page}`, er, [await v2.ix.createBook({ payer: admin.address, index: 0, kind: 0, side, page })], admin);
  }
}
await step("CreateBook ring", er, [await v2.ix.createBook({ payer: admin.address, index: 0, kind: 1, side: 0, page: 0 })], admin);
const now = Math.floor(Date.now() / 1000);
await step("PostPrice", er, [await v2.ix.postPrice({ reporter: admin.address, index: 0, price: 1_000_000n, confidence: 0n, publishTime: now })], admin);
const order = { index: 0, kind: v2.ORDER_LIMIT, stp: v2.STP_ABORT, price: 1_000_000n, clientOrderId: 1n };
await step("PlaceOrder bob ask rests", er, [await v2.ix.placeOrder({ signer: bob.address, side: v2.ASK, quantity: 10n, ...order })], bob);
await step("PlaceOrder alice IOC fills", er, [await v2.ix.placeOrder({ signer: alice.address, side: v2.BID, ...order, kind: v2.ORDER_IOC, quantity: 10n })], alice);
await step("ConsumeEvents", er, [await v2.ix.consumeEvents({ index: 0, max: 8, makers: [bob.address] })], admin);

// An empty fee payer must leave trading unlocked, then recover without a restart.
const keeper = new Keeper(configFromEnv({ VALIDATOR: o.validator, CHECKPOINT_CADENCE_SECONDS: "0" }, ["--send"]), er, admin);
await keeper.tick();
if (!keeper.payer?.low || v2.decodeMarket((await accountBytes(er, marketPda)).data).checkpointLock) {
  throw new Error("Underfunded checkpoint guard failed");
}
console.log("PASS: no market lock while the payer is low");
const checkpoint = await v2.checkpointPda();
await step("Fund the local rent pool", l1, [getTransferSolInstruction({source: admin, destination: (await deriveRentPda())[0], amount: 50_000_000n})], admin);
await step("Fund checkpoint", l1, [await lamportsDelegatedTransferIx(admin.address, checkpoint, 50_000_000n, crypto.getRandomValues(new Uint8Array(32)))], admin);
await until("top-up in rollup", async () => (await accountBytes(er, checkpoint)).lamports >= 50_000_000n);
await keeper.tick();
const jobs = keeper.status.report(Math.floor(Date.now()/1000), 30, []).jobs;
if (keeper.payer.low || jobs.checkpointUser?.landed !== 2 || jobs.finishCheckpoint?.landed !== 1) {
  throw new Error("Keeper failed after funding: " + JSON.stringify(jobs));
}
steps.push({ step: "Keeper funded and both traders checkpointed", where: "ER", signature: jobs.finishCheckpoint.lastSignature });
const ckpt = await until("the checkpoint on L1", async () => {
  const a = await accountBytes(l1, await v2.checkpointPda());
  return a && v2.decodeCheckpoint(a.data).completeId > 0n ? a : null;
}, 60_000);
steps.push({ step: "checkpoint complete on L1 (commit landed)", where: "L1", ms: ckpt.ms });

await step("RequestWithdrawal alice 100 USDC (commit + action)", er, [
  await v2.ix.requestWithdrawal({ owner: alice.address, mint: mint.address, amount: 100_000_000n, rollup }),
], alice);
const ata = await v2.ataPda(alice.address, mint.address);
const paid = await until("the payout on L1", async () => {
  const { value } = await l1.getTokenAccountBalance(ata).send();
  return BigInt(value.amount) === 600_000_000n ? value.amount : null;
}, 60_000);
steps.push({ step: "payout on L1 after the request", where: "L1", ms: paid.ms, detail: `ATA ${paid.value}` });
writeFileSync(o.out, JSON.stringify({ l1: o.l1, er: o.er, steps }, null, 2));
console.log(`done: ${steps.length} steps written to ${o.out}`);
