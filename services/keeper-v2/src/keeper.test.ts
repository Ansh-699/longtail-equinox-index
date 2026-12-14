import { readFileSync } from "node:fs";
import {
  generateKeyPairSigner,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
  type Instruction,
} from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as v2 from "../../../clients/equinox-v2/src/index.ts";
import { configFromEnv, Keeper } from "./keeper.ts";
import { MemoryLedger } from "./ledger.ts";
import { publicStatus, stalled, Status } from "./status.ts";

const fixture = JSON.parse(readFileSync(new URL("../../../clients/equinox-v2/fixtures/v2.json", import.meta.url), "utf8"));
const sample = (name: string) => new Uint8Array(Buffer.from(fixture.samples[name].hex, "hex"));

describe("status", () => {
  it("reports landed ages and is healthy only while required jobs are fresh", () => {
    const s = new Status(1_000);
    s.landed("postPrice", "sig1", 1_010);
    s.failed("liquidate", "NotLiquidatable");
    const report = s.report(1_030, 30, ["postPrice"]);
    expect(report.jobs.postPrice).toMatchObject({ ageSeconds: 20, landed: 1, lastSignature: "sig1" });
    expect(report.jobs.liquidate).toMatchObject({ ageSeconds: null, failed: 1, lastError: "NotLiquidatable" });
    expect(report.healthy).toBe(true);
    expect(s.report(1_041, 30, ["postPrice"]).healthy).toBe(false);
    expect(s.report(1_030, 30, ["postPrice", "finishCheckpoint"]).healthy).toBe(false);
  });

  it("calls the process stalled after a minute without a successful tick", () => {
    expect(stalled(1_000_000, 1_060_000)).toBe(false);
    expect(stalled(1_000_000, 1_060_001)).toBe(true);
  });
});

/**
 * An RPC that answers like a validator and keeps what it was sent.
 * `statusErr` is the error of every transaction, or one per transaction in
 * the order sent; `accounts` and `lamports` answer the reads.
 */
function fakeRpc(statusErr: unknown = null, extra: { accounts?: Map<Address, Uint8Array>; lamports?: bigint; refuse?: () => unknown } = {}) {
  const sent: string[] = [];
  const options: Record<string, unknown>[] = [];
  const call = <T>(value: T) => ({ send: async () => value });
  const rpc = {
    getLatestBlockhash: () => call({ value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 10n } }),
    sendTransaction: (wire: string, o: Record<string, unknown>) => ({
      send: async () => {
        const refusal = extra.refuse?.();
        if (refusal) throw refusal;
        sent.push(wire);
        options.push(o);
        return "sig";
      },
    }),
    getSignatureStatuses: () =>
      call({ value: [{ err: Array.isArray(statusErr) ? statusErr[sent.length - 1] : statusErr, confirmationStatus: "confirmed" }] }),
    getBalance: () => call({ value: extra.lamports ?? 0n }),
    getMultipleAccounts: (addresses: Address[]) =>
      call({
        value: addresses.map((a) => {
          const bytes = extra.accounts?.get(a);
          return bytes ? { lamports: 1n, data: [Buffer.from(bytes).toString("base64"), "base64"] } : null;
        }),
      }),
  };
  return { rpc, sent, options };
}

/** The account addresses of the transaction's only instruction. */
function accountsOf(wire: string): Address[] {
  const message = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(getBase64Encoder().encode(wire)).messageBytes);
  return message.instructions[0].accountIndices!.map((i) => message.staticAccounts[i]);
}

const unused = async () => { throw new Error("unused"); };

describe("submit", () => {
  const config = configFromEnv({}, ["node", "keeper.ts"]);

  it("only logs in dry-run mode", async () => {
    const signer = await generateKeyPairSigner();
    const { rpc, sent } = fakeRpc();
    const keeper = new Keeper(config, rpc as never, signer, async () => { throw new Error("unused"); });
    const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await keeper.submit("consumeEvents", [])).toBe(false);
    quiet.mockRestore();
    expect(sent).toEqual([]);
  });

  it("signs with the keeper key as fee payer and records the landing", async () => {
    const signer = await generateKeyPairSigner();
    const { rpc, sent } = fakeRpc();
    const keeper = new Keeper({ ...config, send: true }, rpc as never, signer, async () => { throw new Error("unused"); });
    const instruction: Instruction = await v2.ix.beginCheckpoint({ keeper: signer.address, indexes: [0] });
    expect(await keeper.submit("beginCheckpoint", [instruction])).toBe(true);
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(sent[0]));
    expect(Object.keys(tx.signatures)).toEqual([signer.address]);
    expect(Object.values(tx.signatures)[0]).not.toBeNull();
    expect(keeper.status.report(Math.floor(Date.now() / 1000), 30, ["beginCheckpoint"]).healthy).toBe(true);
  });

  it("records a transaction the program refused as failed", async () => {
    const signer = await generateKeyPairSigner();
    const { rpc } = fakeRpc({ InstructionError: [0, { Custom: 0x7022 }] });
    const keeper = new Keeper({ ...config, send: true }, rpc as never, signer, async () => { throw new Error("unused"); });
    const instruction = await v2.ix.updateFunding({ index: 0 });
    const quiet = console.error;
    console.error = () => {};
    expect(await keeper.submit("updateFunding", [instruction])).toBe(false);
    console.error = quiet;
    expect(keeper.status.report(0, 30, []).jobs.updateFunding).toMatchObject({ failed: 1 });
    expect(keeper.status.report(0, 30, []).jobs.updateFunding.lastError).toContain("28706");
  });
});

describe("configuration", () => {
  it("checkpoints every 12 hours inside a 0.06 SOL daily budget unless told otherwise", () => {
    expect(configFromEnv({}, ["node", "keeper.ts"])).toMatchObject({
      cadenceSeconds: 43_200, minGapSeconds: 300, dailyBudgetLamports: 60_000_000n, stateDir: "/var/lib/equinox-keeper-v2", l1RpcUrl: undefined, send: false,
    });
    expect(
      configFromEnv({ CHECKPOINT_DAILY_BUDGET_LAMPORTS: "5", STATE_DIR: "/x", L1_RPC_URL: "http://l1", CHECKPOINT_CADENCE_SECONDS: "60" }, ["--send"]),
    ).toMatchObject({ cadenceSeconds: 60, dailyBudgetLamports: 5n, stateDir: "/x", l1RpcUrl: "http://l1", send: true });
  });
});

describe("liquidation", () => {
  const config = { ...configFromEnv({}, []), send: true };
  const target = v2.decodeUserAccount(sample("user")).owner;
  const marginError = { InstructionError: [0, { Custom: 0x7016 }] };
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it("retries once without the LP vault when the vault lacks the margin", async () => {
    const signer = await generateKeyPairSigner();
    const { rpc, sent } = fakeRpc([marginError, null]);
    const keeper = new Keeper(config, rpc as never, signer, unused);
    expect(await keeper.liquidate(target, 0, [])).toBe(true);
    expect(sent).toHaveLength(2);
    const vault = await v2.userPda(await v2.fundOwner(v2.FUND_LP_VAULT));
    expect(accountsOf(sent[0])).toContain(vault);
    expect(accountsOf(sent[1])).not.toContain(vault);
    expect(accountsOf(sent[1])).toHaveLength(accountsOf(sent[0]).length - 1);
    expect(keeper.status.report(0, 30, []).jobs.liquidate).toMatchObject({ landed: 1, failed: 1 });
  });

  it("does not retry another refusal, and gives up after the one retry", async () => {
    const signer = await generateKeyPairSigner();
    const healthy = fakeRpc({ InstructionError: [0, { Custom: 0x7022 }] });
    expect(await new Keeper(config, healthy.rpc as never, signer, unused).liquidate(target, 0, [])).toBe(false);
    expect(healthy.sent).toHaveLength(1);
    const twice = fakeRpc(marginError);
    expect(await new Keeper(config, twice.rpc as never, signer, unused).liquidate(target, 0, [])).toBe(false);
    expect(twice.sent).toHaveLength(2);
  });
});

describe("payouts", () => {
  const alice = v2.decodeUserAccount(sample("user"));
  const config = { ...configFromEnv({}, []), send: true };
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => {}));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const record = (disc: string, layout: { size: number; fields: Record<string, number> }, values: Record<string, bigint>) => {
    const bytes = new Uint8Array(layout.size);
    bytes.set(new TextEncoder().encode(disc));
    bytes.set(sample("user").subarray(16, 48), layout.fields.owner);
    for (const [field, value] of Object.entries(values)) new DataView(bytes.buffer).setBigUint64(layout.fields[field], value, true);
    return bytes;
  };
  /** The Solana copies: the fixture's user, a finished checkpoint, 500,000 deposited since the record and 400,000 requested. */
  async function l1Accounts(completeId = alice.ckptId) {
    const checkpoint = sample("checkpoint");
    checkpoint[fixture.layouts.Checkpoint.fields.in_progress] = 0;
    new DataView(checkpoint.buffer).setBigUint64(fixture.layouts.Checkpoint.fields.complete_id, completeId, true);
    const exchange = sample("exchange");
    return new Map<Address, Uint8Array>([
      [await v2.exchangePda(), exchange],
      [await v2.checkpointPda(), checkpoint],
      [await v2.userPda(alice.owner), sample("user")],
      [await v2.receiptPda(alice.owner), record("EQ2RCPT_", fixture.layouts.Receipt, { deposited_total: 1_600_000n })],
      [await v2.ticketPda(alice.owner), record("EQ2TICKT", fixture.layouts.WithdrawTicket, { requested_total: 400_000n })],
    ]);
  }
  const keeperOn = async (l1: ReturnType<typeof fakeRpc>, overrides = {}) => {
    const keeper = new Keeper({ ...config, ...overrides }, fakeRpc().rpc as never, await generateKeyPairSigner(), unused, { l1: l1.rpc as never });
    keeper.owners = [alice.owner];
    return keeper;
  };

  it("sends PayWithdrawal on Solana with preflight on, to the owner's token account", async () => {
    const l1 = fakeRpc(null, { accounts: await l1Accounts(), lamports: 100_000_000n });
    const keeper = await keeperOn(l1);
    await keeper.payouts();
    expect(l1.sent).toHaveLength(1);
    expect(l1.options[0]).toMatchObject({ skipPreflight: false, preflightCommitment: "confirmed" });
    const mint = v2.decodeExchange(sample("exchange")).collateralMint;
    expect(accountsOf(l1.sent[0])).toEqual((await v2.ix.payWithdrawal({ owner: alice.owner, mint })).accounts!.map((a) => a.address));
    expect(keeper.keeperL1).toEqual({ address: keeper.signer.address, lamports: 100_000_000, low: false });
    expect(keeper.status.report(0, 30, []).jobs.payWithdrawal).toMatchObject({ landed: 1, failed: 0 });
    // The payment may not show in the next read: the owner rests instead of being paid twice.
    await keeper.payouts();
    expect(l1.sent).toHaveLength(1);
  });

  it("keeps the rollup's sends without preflight", async () => {
    const rollup = fakeRpc();
    const keeper = new Keeper(config, rollup.rpc as never, await generateKeyPairSigner(), unused);
    await keeper.submit("updateFunding", [await v2.ix.updateFunding({ index: 0 })]);
    expect(rollup.options[0]).toMatchObject({ skipPreflight: true });
  });

  it("sends nothing while the record is ahead of the checkpoint, in a dry run, or without a Solana RPC", async () => {
    const ahead = fakeRpc(null, { accounts: await l1Accounts(alice.ckptId - 1n), lamports: 19_999_999n });
    const early = await keeperOn(ahead);
    await early.payouts();
    expect(ahead.sent).toHaveLength(0);
    expect(early.keeperL1).toMatchObject({ lamports: 19_999_999, low: true });
    const dry = fakeRpc(null, { accounts: await l1Accounts() });
    await (await keeperOn(dry, { send: false })).payouts();
    expect(dry.sent).toHaveLength(0);
    const none = new Keeper(config, fakeRpc().rpc as never, await generateKeyPairSigner(), unused);
    none.owners = [alice.owner];
    await none.payouts();
    expect(none.keeperL1).toBeNull();
  });

  it("backs off a user whose payout is refused: 15 s, then 30 s", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    let attempts = 0;
    const l1 = fakeRpc(null, { accounts: await l1Accounts(), lamports: 100_000_000n, refuse: () => (attempts++, new Error("Transaction simulation failed")) });
    const keeper = await keeperOn(l1);
    const after = async (seconds: number) => {
      vi.setSystemTime(1_800_000_000_000 + seconds * 1_000);
      await keeper.payouts();
      return attempts;
    };
    expect(await after(0)).toBe(1);
    expect(await after(14)).toBe(1);
    expect(await after(15)).toBe(2);
    expect(await after(44)).toBe(2);
    expect(await after(45)).toBe(3);
    expect(keeper.status.report(0, 30, []).jobs.payWithdrawal).toMatchObject({ landed: 0, failed: 3 });
    expect(l1.sent).toHaveLength(0);
  });
});

describe("status report", () => {
  const config = { ...configFromEnv({}, []), rollup: { validator: v2.SYSTEM_PROGRAM_ID } };
  const view = { finishedAt: 1_000, usersDue: 8, estimateLamports: 14_000_000n, withdrawalsWaiting: 0 };
  const build = async () => {
    const keeper = new Keeper(config, fakeRpc().rpc as never, await generateKeyPairSigner(), unused, { ledger: new MemoryLedger() });
    keeper.payer = { lamports: "493265600", required: "16000000", low: false };
    keeper.checkpoint = { ...view };
    return keeper;
  };

  it("reports the checkpoint budget and the payer's runway", async () => {
    const keeper = await build();
    expect(keeper.report(1_600).payer).toEqual({ lamports: "493265600", required: "16000000", low: false, runwayDays: null });
    keeper.ledger.record({ at: 1_500, lamports: 14_000_000, id: "1" });
    keeper.ledger.record({ at: 1_550, lamports: 14_000_000, id: "2" });
    const report = keeper.report(1_600);
    expect(report.healthy).toBe(true);
    expect(report.checkpoint).toEqual({
      finishedAt: 1_000, ageSeconds: 600, cadenceSeconds: 43_200, minGapSeconds: 300, usersDue: 8, estimateLamports: 14_000_000,
      spent24hLamports: 28_000_000, dailyBudgetLamports: 60_000_000, budgetBlocked: false, withdrawalsWaiting: 0,
    });
    // 493,265,600 / 28,000,000 a day.
    expect(report.payer?.runwayDays).toBe(17.62);
    expect(Object.keys(report)).toEqual(["startedAt", "uptimeSeconds", "healthy", "jobs", "payer", "checkpoint", "keeperL1", "markets"]);
  });

  it("is unhealthy when the payer is low, the budget blocks a waiting withdrawal, or the Solana wallet is low", async () => {
    const low = await build();
    low.payer = { lamports: "1", required: "16000000", low: true };
    expect(low.report(1_600).healthy).toBe(false);

    const blocked = await build();
    for (const id of ["1", "2", "3", "4"]) blocked.ledger.record({ at: 1_500, lamports: 14_000_000, id });
    expect(blocked.report(1_600)).toMatchObject({ healthy: true, checkpoint: { budgetBlocked: true, withdrawalsWaiting: 0 } });
    blocked.checkpoint = { ...view, withdrawalsWaiting: 2 };
    expect(blocked.report(1_600)).toMatchObject({ healthy: false, checkpoint: { budgetBlocked: true, withdrawalsWaiting: 2 } });

    const wallet = await build();
    wallet.keeperL1 = { address: wallet.signer.address, lamports: 5, low: true };
    expect(wallet.report(1_600).healthy).toBe(false);
    wallet.keeperL1.low = false;
    expect(wallet.report(1_600).healthy).toBe(true);
  });

  it("shows the public only health, job ages, counts and signatures, and the named sections", async () => {
    const keeper = await build();
    keeper.status.landed("postPrice", "sig1", 1_590);
    keeper.status.failed("liquidate", "secret detail from an RPC");
    keeper.markets.set("OPENAI", { posting: false, reason: "confidence above 1%" });
    keeper.keeperL1 = { address: keeper.signer.address, lamports: 100_000_000, low: false };
    const full = keeper.report(1_600);
    const open = publicStatus(full);
    expect(Object.keys(open)).toEqual(["healthy", "jobs", "checkpoint", "payer", "keeperL1", "markets"]);
    expect(open.jobs).toEqual({
      postPrice: { ageSeconds: 10, landed: 1, failed: 0, lastSignature: "sig1" },
      liquidate: { ageSeconds: null, landed: 0, failed: 1, lastSignature: null },
    });
    expect(JSON.stringify(open)).not.toContain("secret");
    expect(open.markets).toEqual({ OPENAI: { posting: false, reason: "confidence above 1%" } });
    expect(open).toMatchObject({ healthy: true, checkpoint: full.checkpoint, payer: full.payer, keeperL1: full.keeperL1 });
  });
});
