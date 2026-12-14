/**
 * equinox-v2 keeper: one loop against the rollup endpoint that posts
 * prices, consumes fills, cranks funding, liquidates and runs checkpoints,
 * and a second, slower loop against Solana that pays the withdrawals a
 * checkpoint has vouched for. Every decision is in `decide.ts`; this file
 * only reads accounts, builds transactions and records what landed.
 *
 *   node services/keeper-v2/src/keeper.ts            # decide and log only
 *   node services/keeper-v2/src/keeper.ts --send     # sign and send
 *
 * Environment: see README.md.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import {
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import * as v2 from "../../../clients/equinox-v2/src/index.ts";
import {
  budgetBlocks,
  checkpointDecision,
  checkpointEstimate,
  checkpointUsers,
  confidenceLimitBps,
  frozenAccounts,
  fundingDue,
  liquidationCandidates,
  makersToConsume,
  nextPost,
  openMarkets,
  payoutBackoffSeconds,
  payoutDecision,
  retryWithoutLp,
  slotStale,
  withdrawalsWaiting,
  type IndexQuote,
  type ReporterConfig,
} from "./decide.ts";
import { FileLedger, MemoryLedger, type SpendLedger } from "./ledger.ts";
import { publicStatus, stalled, Status } from "./status.ts";

type MarketConfig = { index: number; symbol: string } & ReporterConfig;

export type Config = {
  rpcUrl: string;
  /** Solana RPC for `PayWithdrawal`; unset, nothing is paid out. */
  l1RpcUrl?: string;
  rollup?: v2.Rollup;
  indexUrl?: string;
  markets: MarketConfig[];
  tickMs: number;
  fundingIntervalSeconds: number;
  cadenceSeconds: number;
  minGapSeconds: number;
  notionalAtRisk: bigint;
  /** Most the checkpoints of 24 hours may cost before a withdrawal or the notional rule stops starting one. */
  dailyBudgetLamports: bigint;
  stateDir: string;
  statusPort: number;
  send: boolean;
};

export function configFromEnv(env: NodeJS.ProcessEnv, argv: string[]): Config {
  return {
    rpcUrl: env.ER_RPC_URL ?? "http://127.0.0.1:7799",
    l1RpcUrl: env.L1_RPC_URL || undefined,
    rollup: env.VALIDATOR ? { validator: address(env.VALIDATOR) } : undefined,
    indexUrl: env.INDEX_URL,
    markets: JSON.parse(env.MARKETS_JSON ?? "[]"),
    tickMs: Number(env.TICK_MS ?? 1_000),
    fundingIntervalSeconds: Number(env.FUNDING_INTERVAL_SECONDS ?? 60),
    cadenceSeconds: Number(env.CHECKPOINT_CADENCE_SECONDS ?? 43_200),
    minGapSeconds: Number(env.CHECKPOINT_MIN_GAP_SECONDS ?? 300),
    notionalAtRisk: BigInt(env.CHECKPOINT_NOTIONAL_AT_RISK ?? 1_000_000_000_000),
    dailyBudgetLamports: BigInt(env.CHECKPOINT_DAILY_BUDGET_LAMPORTS ?? 60_000_000),
    stateDir: env.STATE_DIR ?? "/var/lib/equinox-keeper-v2",
    statusPort: Number(env.STATUS_PORT ?? 8787),
    send: argv.includes("--send"),
  };
}

type Rpc = ReturnType<typeof createSolanaRpc>;
const now = () => Math.floor(Date.now() / 1000);
const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));

/** The keeper's Solana balance below which `keeperL1.low` is set: 4,000 payout fees. */
export const KEEPER_L1_LOW_LAMPORTS = 20_000_000n;
/** How often the payout loop reads Solana. */
export const PAYOUT_INTERVAL_SECONDS = 15;
/** After a payout lands the user rests this long, so a read that lags the payment cannot send it twice. */
const PAID_HOLD_SECONDS = 60;

/** An error with what the RPC said about it: a refused simulation names the program error only in its context. */
function errorText(error: unknown): string {
  const e = error as { context?: unknown; cause?: unknown };
  const parts = [String(error)];
  if (e?.context) parts.push(json(e.context));
  if (e?.cause) parts.push(errorText(e.cause));
  return parts.join(" ");
}

type Sent = { ok: true; signature: string } | { ok: false; error: string | null };

/** `commitment` is left to the endpoint's default unless given (the rollup reads keep theirs). */
async function fetchBytes(rpc: Rpc, accounts: Address[], commitment?: "confirmed"): Promise<(Uint8Array | null)[]> {
  const out: (Uint8Array | null)[] = [];
  for (let i = 0; i < accounts.length; i += 100) {
    const options = commitment ? { encoding: "base64" as const, commitment } : { encoding: "base64" as const };
    const { value } = await rpc.getMultipleAccounts(accounts.slice(i, i + 100), options).send();
    for (const account of value) out.push(account ? new Uint8Array(Buffer.from(account.data[0], "base64")) : null);
  }
  return out;
}

/** Every user account the endpoint holds for the program. */
async function fetchUsers(rpc: Rpc): Promise<v2.UserAccount[]> {
  const accounts = await rpc
    .getProgramAccounts(v2.PROGRAM_ID, { encoding: "base64", filters: [{ dataSize: BigInt(v2.SIZES.UserAccount) }] })
    .send();
  return accounts.map((a) => v2.decodeUserAccount(new Uint8Array(Buffer.from(a.account.data[0], "base64"))));
}

export async function snapshot(rpc: Rpc) {
  const { value: [config, board, payer] } = await rpc.getMultipleAccounts([
    await v2.exchangePda(), await v2.priceBoardPda(), await v2.checkpointPda(),
  ], { encoding: "base64" }).send();
  if (!config || !board || !payer) throw new Error("exchange, board or checkpoint missing on this endpoint");
  const exchange = v2.decodeExchange(Buffer.from(config.data[0], "base64"));
  const indexes = openMarkets(exchange);
  const marketBytes = await fetchBytes(rpc, await Promise.all(indexes.map(v2.marketPda)));
  const ringBytes = await fetchBytes(rpc, await Promise.all(indexes.map(v2.ringPda)));
  return {
    exchange,
    board: v2.decodePriceBoard(Buffer.from(board.data[0], "base64")),
    checkpoint: v2.decodeCheckpoint(Buffer.from(payer.data[0], "base64")),
    payerLamports: payer.lamports,
    indexes,
    markets: marketBytes.map((b) => v2.decodeMarket(b!)),
    rings: ringBytes.map((b) => (b ? v2.decodeFillRing(b) : null)),
    users: await fetchUsers(rpc),
  };
}

// Budget every commit at the unsponsored rate. Leave 2M for rent and
// concurrent changes. A new checkpoint locks every market until it finishes.
export function checkpointBudget(s: Awaited<ReturnType<typeof snapshot>>) {
  const pending = s.checkpoint.inProgress ? s.checkpoint.pendingId : -1n;
  const users = checkpointUsers(s.exchange, s.users, pending).length;
  const required = 2_000_000n + BigInt(users + s.indexes.length + 2) * 1_000_000n;
  return { lamports: String(s.payerLamports), required: String(required), low: s.payerLamports < required };
}

export type MarketView = {
  posting: boolean;
  reason: string | null;
  confidencePct: number | null;
  limitPct: number;
  /** Publish time of the board slot, 0 when it has never been posted. */
  publishTime: number;
};

export type CheckpointView = { finishedAt: number; usersDue: number; estimateLamports: bigint; withdrawalsWaiting: number };

export class Keeper {
  payer: ReturnType<typeof checkpointBudget> | null = null;
  /** What the last tick saw of the checkpoint, for the status. */
  checkpoint: CheckpointView | null = null;
  /** The keeper's own Solana balance, read by the payout loop. */
  keeperL1: { address: Address; lamports: number; low: boolean } | null = null;
  /**
   * Per configured market: whether the last tick posted its price, the
   * refusal sentence when it did not, the quote's confidence and the limit
   * it was held to (percent of price), and the slot's publish time.
   */
  readonly markets = new Map<string, MarketView>();
  /** Owners whose account is frozen by a position in a market with a stale slot, as of the last tick. */
  frozen: Address[] | null = null;
  /** The last line logged per market, numbers left out: a market is logged when what happens to it changes. */
  private logged = new Map<string, string>();
  readonly status = new Status(now());
  private failedLiquidations = new Map<Address, number>();
  /** Owners of the user accounts the rollup held at the last tick: whom the payout loop looks at. */
  owners: Address[] = [];
  /** Per owner: failed payouts in a row and when the next attempt may go. */
  private payoutState = new Map<Address, { failures: number; until: number }>();

  readonly config: Config;
  readonly rpc: Rpc;
  readonly signer: KeyPairSigner;
  readonly fetchQuote: (symbol: string) => Promise<IndexQuote>;
  readonly l1: Rpc | null;
  readonly ledger: SpendLedger;

  constructor(
    config: Config,
    rpc: Rpc,
    signer: KeyPairSigner,
    fetchQuote: (symbol: string) => Promise<IndexQuote>,
    extra: { l1?: Rpc; ledger?: SpendLedger } = {},
  ) {
    this.config = config;
    this.rpc = rpc;
    this.signer = signer;
    this.fetchQuote = fetchQuote;
    this.l1 = extra.l1 ?? null;
    this.ledger = extra.ledger ?? new MemoryLedger();
  }

  /**
   * Signs and sends one transaction; records it under `job`. Logs only
   * without `--send`. The rollup has no preflight worth waiting for; a
   * Solana send is simulated first, so a transaction that would fail costs
   * no fee, and counts as landed only once confirmed.
   */
  async send(job: string, instructions: Instruction[], where: "rollup" | "l1" = "rollup"): Promise<Sent> {
    if (!this.config.send) {
      console.log(`[dry-run] ${job}: ${instructions.length} instruction(s)`);
      return { ok: false, error: null };
    }
    const onL1 = where === "l1";
    const rpc = onL1 ? this.l1 : this.rpc;
    try {
      if (!rpc) throw new Error("no Solana RPC configured (L1_RPC_URL)");
      const { value: blockhash } = await (onL1 ? rpc.getLatestBlockhash({ commitment: "confirmed" }) : rpc.getLatestBlockhash()).send();
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(this.signer, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions(instructions, m),
      );
      const tx = await signTransactionMessageWithSigners(message);
      const wire = getBase64EncodedWireTransaction(tx);
      await (onL1
        ? rpc.sendTransaction(wire, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" })
        : rpc.sendTransaction(wire, { encoding: "base64", skipPreflight: true })
      ).send();
      const signature = getSignatureFromTransaction(tx);
      const [polls, pauseMs] = onL1 ? [120, 500] : [30, 200];
      for (let i = 0; i < polls; i++) {
        const { value } = await rpc.getSignatureStatuses([signature]).send();
        const status = value[0];
        if (status?.err) throw new Error(json(status.err));
        const level = status?.confirmationStatus;
        if (onL1 ? level === "confirmed" || level === "finalized" : level) {
          this.status.landed(job, signature, now());
          return { ok: true, signature };
        }
        await new Promise((r) => setTimeout(r, pauseMs));
      }
      throw new Error(`not confirmed: ${signature}`);
    } catch (error) {
      const text = errorText(error);
      this.status.failed(job, text);
      console.error(`${job} failed: ${text}`);
      return { ok: false, error: text };
    }
  }

  /** `send` to the rollup, as a yes or no. */
  async submit(job: string, instructions: Instruction[]): Promise<boolean> {
    return (await this.send(job, instructions)).ok;
  }

  /**
   * `Liquidate` with the LP vault as backstop, after `pending` (the market's
   * unconsumed fills) in the same transaction. A vault that cannot carry the
   * remainder reverts the book fills too, so on `InsufficientMargin` it is
   * sent once more without the vault: what the book takes still closes.
   */
  async liquidate(target: Address, index: number, pending: Instruction[]): Promise<boolean> {
    const attempt = async (withLp: boolean) =>
      this.send("liquidate", [...pending, await v2.ix.liquidate({ liquidator: this.signer.address, target, index, withLp })]);
    let sent = await attempt(true);
    if (!sent.ok && retryWithoutLp(sent.error)) sent = await attempt(false);
    return sent.ok;
  }

  /** Logs `line` unless the market's last line said the same apart from its numbers. */
  private note(symbol: string, line: string) {
    const kind = line.replace(/\d+(\.\d+)?/g, "#");
    if (this.logged.get(symbol) === kind) return;
    this.logged.set(symbol, kind);
    console.log(line);
  }

  /** Counts a checkpoint against the daily budget once, by its pending id. */
  private recordSpend(pendingId: bigint, at: number, lamports: bigint) {
    const id = String(pendingId);
    if (this.config.send && !this.ledger.has(id)) this.ledger.record({ at, lamports: Number(lamports), id });
  }

  async tick() {
    const s = await snapshot(this.rpc);
    this.payer = this.config.rollup ? checkpointBudget(s) : null;
    const t = now();
    this.owners = s.users.map((u) => u.owner);
    // From the board as this tick read it: a slot it goes on to resume shows as fresh one tick later.
    this.frozen = frozenAccounts(s.users, s.board, t);
    const due = checkpointUsers(s.exchange, s.users, s.checkpoint.inProgress ? s.checkpoint.pendingId : -1n);
    const estimate = checkpointEstimate(due.length, s.indexes.length);
    this.checkpoint = {
      finishedAt: Number(s.checkpoint.finishedAt),
      usersDue: due.length,
      estimateLamports: estimate,
      withdrawalsWaiting: withdrawalsWaiting(s.exchange, s.users, s.board, t),
    };
    const consume = async (position: number) => {
      const ring = s.rings[position];
      if (!ring || ring.events.length === 0) return [];
      return [await v2.ix.consumeEvents({ index: s.indexes[position], max: 8, makers: makersToConsume(ring, 8) })];
    };

    // Prices first: everything else reads them. A market that is not posted goes stale after
    // 10 s; the program then makes it reduce-only and its holders' accounts wait.
    if (this.config.indexUrl) {
      for (const m of this.config.markets) {
        const slot = s.board.slots[m.index];
        const seen = { confidencePct: null as number | null, limitPct: Number(confidenceLimitBps(slot, t)) / 100, publishTime: Number(slot.publishTime) };
        const age = seen.publishTime === 0 ? "slot never posted" : `slot ${slotStale(slot, t) ? "stale, " : ""}${t - seen.publishTime} s old`;
        const refused = (reason: string, view = seen) => {
          this.markets.set(m.symbol, { posting: false, reason, ...view });
          this.note(m.symbol, `${m.symbol}: not posting: ${reason} (limit ${view.limitPct.toFixed(2)}%, ${age})`);
        };
        let quote: IndexQuote;
        try {
          quote = await this.fetchQuote(m.symbol);
        } catch (error) {
          this.status.failed("postPrice", String(error));
          refused("index unreachable");
          continue;
        }
        try {
          const decision = nextPost(quote, slot, t, m);
          const view = { ...seen, confidencePct: decision.confidencePct, limitPct: decision.limitPct };
          if (!decision.post) {
            refused(decision.reason, view);
            continue;
          }
          const width = `confidence ${decision.confidencePct.toFixed(2)}%, limit ${decision.limitPct.toFixed(2)}%, ${age}`;
          if (!this.config.send) {
            this.note(m.symbol, `${m.symbol}: would post ${decision.price} (${width})`);
            this.markets.set(m.symbol, { posting: false, reason: "dry run", ...view });
            continue;
          }
          const { price, confidence, publishTime } = decision;
          if (await this.submit("postPrice", [await v2.ix.postPrice({ reporter: this.signer.address, index: m.index, price, confidence, publishTime })])) {
            this.markets.set(m.symbol, { posting: true, reason: null, ...view, publishTime });
            this.note(m.symbol, `${m.symbol}: posting (${width})`);
          } else {
            refused("post failed", view);
          }
        } catch (error) {
          this.status.failed("postPrice", String(error));
          refused("post failed");
        }
      }
    }

    for (const [position, index] of s.indexes.entries()) {
      const pending = await consume(position);
      if (pending.length) await this.submit("consumeEvents", pending);
      if (fundingDue(s.markets[position], s.board.slots[index], t, this.config.fundingIntervalSeconds)) {
        // Fills are consumed in the same transaction: funding refuses while they wait.
        await this.submit("updateFunding", [...pending, await v2.ix.updateFunding({ index })]);
      }
    }

    // Accounts that refused recently (NotLiquidatable at the median) rest a minute.
    const skip = new Set([...this.failedLiquidations].filter(([, at]) => t - at < 60).map(([owner]) => owner));
    for (const { owner, markets } of liquidationCandidates(s.users, s.board, t, skip)) {
      const index = markets[0];
      if (!(await this.liquidate(owner, index, await consume(s.indexes.indexOf(index))))) this.failedLiquidations.set(owner, t);
    }

    const decision = checkpointDecision({
      checkpoint: s.checkpoint, exchange: s.exchange, markets: s.markets, users: s.users, board: s.board, now: t,
      policy: { cadenceSeconds: this.config.cadenceSeconds, minGapSeconds: this.config.minGapSeconds, notionalAtRisk: this.config.notionalAtRisk },
      budget: { spent24h: this.ledger.spent24h(t), estimate, dailyLamports: this.config.dailyBudgetLamports },
    });
    if (decision.action === "idle") return;
    let pendingId = s.checkpoint.pendingId;
    if (decision.action === "run") {
      if (this.payer?.low) return;
      if (!(await this.submit("beginCheckpoint", [await v2.ix.beginCheckpoint({ keeper: this.signer.address, indexes: s.indexes })]))) return;
      pendingId = v2.decodeCheckpoint((await fetchBytes(this.rpc, [await v2.checkpointPda()]))[0]!).pendingId;
      this.recordSpend(pendingId, t, estimate);
    } else {
      // Found running: a begin this process did not see land (a restart, a late confirmation) is counted here.
      this.recordSpend(pendingId, t, checkpointEstimate(due.length + Number(s.checkpoint.usersWritten), s.indexes.length));
    }
    for (const user of checkpointUsers(s.exchange, s.users, pendingId)) {
      await this.submit("checkpointUser", [await v2.ix.checkpointUser({ ...user, rollup: this.config.rollup })]);
    }
    await this.submit("finishCheckpoint", [
      await v2.ix.finishCheckpoint({ keeper: this.signer.address, indexes: s.indexes, rollup: this.config.rollup }),
    ]);
  }

  /**
   * One round of the payout loop: reads the Solana copies of every known
   * user, its receipt and ticket, and sends `PayWithdrawal` where it would
   * move tokens. A user whose payout failed waits 15 s, doubling to 15
   * minutes, before the next attempt.
   */
  async payouts() {
    const l1 = this.l1;
    if (!l1) return;
    const t = now();
    const { value: lamports } = await l1.getBalance(this.signer.address, { commitment: "confirmed" }).send();
    this.keeperL1 = { address: this.signer.address, lamports: Number(lamports), low: lamports < KEEPER_L1_LOW_LAMPORTS };
    const owners = this.owners;
    if (owners.length === 0) return;
    const [exchangeBytes, checkpointBytes] = await fetchBytes(l1, [await v2.exchangePda(), await v2.checkpointPda()], "confirmed");
    if (!exchangeBytes || !checkpointBytes) throw new Error("exchange or checkpoint missing on Solana");
    const exchange = v2.decodeExchange(exchangeBytes);
    const checkpoint = v2.decodeCheckpoint(checkpointBytes);
    const accounts = await Promise.all(owners.map(async (o) => [await v2.userPda(o), await v2.receiptPda(o), await v2.ticketPda(o)]));
    const bytes = await fetchBytes(l1, accounts.flat(), "confirmed");
    for (const [i, owner] of owners.entries()) {
      const [user, receipt, ticket] = bytes.slice(3 * i, 3 * i + 3);
      if (!user || !receipt || !ticket) continue;
      const state = this.payoutState.get(owner);
      if (state && t < state.until) continue;
      let decision;
      try {
        decision = payoutDecision({
          exchange, checkpoint,
          user: v2.decodeUserAccount(user), receipt: v2.decodeReceipt(receipt), ticket: v2.decodeWithdrawTicket(ticket),
        });
      } catch {
        continue; // not this program's accounts any more (closed, or re-created by something else)
      }
      if (!decision.pay) continue;
      console.log(`payWithdrawal: ${owner} is owed ${decision.amount}`);
      const sent = await this.send("payWithdrawal", [await v2.ix.payWithdrawal({ owner, mint: exchange.collateralMint })], "l1");
      if (sent.ok) {
        this.payoutState.set(owner, { failures: 0, until: t + PAID_HOLD_SECONDS });
      } else if (sent.error !== null) {
        const failures = (state?.failures ?? 0) + 1;
        this.payoutState.set(owner, { failures, until: t + payoutBackoffSeconds(failures) });
      }
    }
  }

  /** `GET /status`: the job report plus the payer, the checkpoint budget, the Solana wallet and the markets. */
  report(t = now()) {
    const base = this.status.report(t, 30, this.config.indexUrl ? ["postPrice"] : []);
    const spent = this.ledger.spent24h(t);
    const recorded = this.ledger.recorded24h(t);
    const view = this.checkpoint;
    const checkpoint = view && {
      finishedAt: view.finishedAt,
      ageSeconds: t - view.finishedAt,
      cadenceSeconds: this.config.cadenceSeconds,
      minGapSeconds: this.config.minGapSeconds,
      usersDue: view.usersDue,
      estimateLamports: Number(view.estimateLamports),
      spent24hLamports: Number(spent),
      dailyBudgetLamports: Number(this.config.dailyBudgetLamports),
      budgetBlocked: budgetBlocks({ spent24h: spent, estimate: view.estimateLamports, dailyLamports: this.config.dailyBudgetLamports }),
      withdrawalsWaiting: view.withdrawalsWaiting,
    };
    const payer = this.payer && {
      ...this.payer,
      runwayDays: recorded > 0n ? Math.round((Number(this.payer.lamports) / Number(recorded)) * 100) / 100 : null,
    };
    const healthy =
      base.healthy && !payer?.low && !(checkpoint?.budgetBlocked && checkpoint.withdrawalsWaiting > 0) && !this.keeperL1?.low;
    const markets = Object.fromEntries(
      [...this.markets].map(([symbol, { publishTime, ...m }]) => [symbol, { ...m, slotAgeSeconds: publishTime > 0 ? t - publishTime : null }]),
    );
    const frozenAccounts = this.frozen && { count: this.frozen.length, owners: this.frozen.slice(0, 20) };
    return { ...base, healthy, payer, checkpoint, keeperL1: this.keeperL1, markets, frozenAccounts };
  }
}

async function main() {
  const config = configFromEnv(process.env, process.argv);
  // A dry run signs nothing, so it needs no key: unless one is named it gets a throwaway address.
  const path = process.env.KEEPER_KEYPAIR || (config.send ? `${process.env.HOME}/.config/solana/id.json` : null);
  const signer = path
    ? await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(path, "utf8"))))
    : await generateKeyPairSigner();
  const fetchQuote = async (symbol: string): Promise<IndexQuote> => {
    const response = await fetch(`${config.indexUrl}/v1/index/${encodeURIComponent(symbol)}`, { signal: AbortSignal.timeout(2_000) });
    if (!response.ok) throw new Error(`index ${symbol}: HTTP ${response.status}`);
    return (await response.json()) as IndexQuote;
  };
  const keeper = new Keeper(config, createSolanaRpc(config.rpcUrl), signer, fetchQuote, {
    l1: config.l1RpcUrl ? createSolanaRpc(config.l1RpcUrl) : undefined,
    ledger: new FileLedger(config.stateDir, config.dailyBudgetLamports, now(), config.send),
  });
  createServer((req, res) => {
    const report = keeper.report();
    const body = req.url === "/status" ? report : req.url === "/status/public" ? publicStatus(report) : null;
    res.writeHead(body ? (report.healthy ? 200 : 503) : 404, { "content-type": "application/json" });
    res.end(body ? json(body) : "{}");
  }).listen(config.statusPort, "127.0.0.1");
  console.log(
    `keeper ${signer.address}${path ? "" : " (throwaway: no KEEPER_KEYPAIR)"} on ${config.rpcUrl}, ${config.send ? "sending" : "dry run"}, ` +
      `payouts ${config.l1RpcUrl ? `on ${config.l1RpcUrl}` : "off (no L1_RPC_URL)"}, status :${config.statusPort}/status`,
  );

  // A tick that hangs or keeps failing for a minute ends the process; systemd starts a fresh one.
  let lastOk = Date.now();
  setInterval(() => {
    if (!stalled(lastOk, Date.now())) return;
    console.error(`no successful tick for ${Math.round((Date.now() - lastOk) / 1000)} s: exiting`);
    process.exit(1);
  }, 5_000).unref();

  if (keeper.l1) {
    void (async () => {
      for (;;) {
        try {
          await keeper.payouts();
        } catch (error) {
          keeper.status.failed("payouts", String(error));
          console.error(`payouts failed: ${error}`);
        }
        await new Promise((r) => setTimeout(r, PAYOUT_INTERVAL_SECONDS * 1_000));
      }
    })();
  }

  for (;;) {
    try {
      await keeper.tick();
      lastOk = Date.now();
    } catch (error) {
      keeper.status.failed("tick", String(error));
      console.error(`tick failed: ${error}`);
    }
    await new Promise((r) => setTimeout(r, config.tickMs));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) void main();
