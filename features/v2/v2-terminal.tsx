"use client";

/**
 * The v2 terminal in the same chrome as the v1 terminal (features/trading): market bar, chart,
 * animated order book, ticket and account column. The chart and book are v1's components fed
 * with v2 data: candles from the Equinox Index history, depth and fills from the rollup.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { address } from "@solana/kit";
import { Check, ChevronDown } from "lucide-react";
import * as v2 from "@/clients/equinox-v2/src";
import type { PriceSlot } from "@/clients/equinox-v2/src";
import { openWalletDrawer, TopBar } from "@/components/layout/top-bar";
import { useAppAuth } from "@/components/app-providers";
import { usePrivyIdentity } from "@/components/privy-identity-context";
import { MarketIcon } from "@/components/ui/market-icon";
import { InfoTip } from "@/components/ui/primitives";
import { Spinner } from "@/components/ui/spinner";
import { OrderBookDisplay, useNumericTint } from "@/features/trading/order-book";
import { ChartView } from "@/features/trading/price-chart";
import { TxToasts, type TxToast } from "@/features/trading/tx-toasts";
import { RESOLUTIONS } from "@/features/trading/use-candles";
import type { V3Book } from "@/features/trading/use-v3-book";
import { requestTestFunds } from "@/lib/faucet-client";
import { marketPair } from "@/lib/v3-markets";
import { ARCHITECTURE_URL, COINGECKO_CREDIT, COINGECKO_URL, explorerTx, indexDashboardUrl, V2_CONFIG, type V2Market } from "./config";
import { rollup } from "./chain";
import {
  accountSummary, ASK, BID, bookSide, candlesFromPoints, initialMarginBps, formatShares, formatUsd, lotsFromShares, marketStatus, myOrders, orderProblem, positionViews, priceFromUsd, priceUsd,
  marketLimit, MAX_PRICE_AGE_SECONDS, orderMargin, previewOrder, shortAddress, sharesOf, shownPrice, usd, usdcAtoms, windowStats, type Level,
  boardConfidenceLags, confidenceLabel, formatAge, marketNotices, reduceOnlyRefusal, staleHoldings, type IndexInfo,
} from "./model";
import { useActions, useBase, useIndexHistory, useIndexSummary, useRollup, type LogEntry } from "./use-v2";
import { useSession } from "./session";
import { v2Signer } from "./signer";

const SLIPPAGE_OPTIONS = [10, 50, 100];
/** Opening an account needs about this much SOL. The faucet tops up wallets below the same line (workers/src/faucet.ts, SOL_TOP_UP_BELOW). */
const LOW_SOL_LAMPORTS = 10_000_000n;
/** A test USDC amount: the figure with no dollar sign, because test tokens are not dollars. Prices keep `formatUsd`. */
const formatTestUsdc = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/**
 * `pay_withdrawal` in custody.rs: the rollup pays a request right after committing it, up to the account's last checkpoint
 * record plus its deposits since. The keeper pays the rest after the next checkpoint. Its checkpoint rules as deployed:
 * CHECKPOINT_MIN_GAP_SECONDS 300, a daily budget for early checkpoints, CHECKPOINT_CADENCE_SECONDS 43200.
 * scripts/e2e/v2.mts holds the same sentence and asserts it.
 */
const PAYOUT_RULE = "Paid in seconds when the last checkpoint and your deposits since cover it, otherwise after the next checkpoint. Checkpoints for withdrawals are at least 5 minutes apart and limited per day; otherwise within 12 hours.";
/** Who quotes and who holds the open interest on devnet. The bot is scripts/v2/quote-bot.mjs. */
const LIQUIDITY_RULE = "Liquidity and trades: operator test bots (a fixed quote, a price ladder, and small takers that trade against them).";
/** `liquidation.rs`: anyone may liquidate; half the position; a fee of 1% of what is closed, capped at what the account still holds. */
const LIQUIDATION_RULE = "Liquidation: when an account's equity falls below its maintenance margin, anyone may close half of its position in a market, for a fee of up to 1% of what is closed. No liquidation has happened on devnet yet.";
/** The index history is one sample a minute for up to one day: the four shortest intervals. */
const INTERVALS = RESOLUTIONS.slice(0, 4);

const FOCUS = "focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--t-up)]";
const INPUT = `tnum h-[44px] w-full rounded-[4px] border border-[var(--t-border-strong)] bg-[var(--t-surface)] px-[10px] pr-14 text-[16px] text-[var(--t-text)] placeholder:text-[var(--t-text-3)] sm:h-[34px] sm:text-[14px] ${FOCUS}`;
const SUFFIX = "pointer-events-none absolute right-[10px] top-1/2 -translate-y-1/2 text-[12px] text-[var(--t-text-3)]";
const LABEL = "text-[13px] text-[var(--t-text-2)]";
const ROW = "flex min-h-[22px] flex-wrap items-center justify-between gap-x-2 border-b border-[var(--t-surface-2)] last:border-b-0";
const CHIP = `tnum h-[36px] rounded-[4px] border border-[var(--t-border-strong)] bg-[var(--t-surface)] text-[12px] text-[var(--t-text-2)] hover:text-[var(--t-text)] sm:h-[26px] ${FOCUS}`;
const BUTTON = `inline-flex h-[34px] items-center justify-center whitespace-nowrap rounded-[4px] border border-[var(--t-border-strong)] bg-[var(--t-surface)] px-3 text-[13px] font-medium text-[var(--t-text)] transition-colors hover:bg-[var(--t-surface-3)] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const BUTTON_SMALL = `inline-flex h-[26px] items-center justify-center whitespace-nowrap rounded-[4px] border border-[var(--t-border-strong)] bg-[var(--t-surface)] px-2.5 text-[12px] font-medium text-[var(--t-text)] transition-colors hover:bg-[var(--t-surface-3)] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const BUTTON_PRIMARY = `inline-flex h-[38px] w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--t-up-3)] px-4 text-[14px] font-semibold text-[var(--t-on-fill)] transition-colors hover:bg-[var(--t-up-2)] disabled:cursor-not-allowed disabled:bg-[var(--t-surface-3)] disabled:text-[var(--t-text-2)] ${FOCUS}`;
const BUTTON_DANGER = `inline-flex h-[26px] items-center justify-center rounded-[4px] border border-[var(--t-down)] px-2.5 text-[12px] font-medium text-[var(--t-down)] transition-colors hover:bg-[var(--t-down-soft)] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const SECTION_TITLE = "text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--t-text-2)]";

type Kind = "market" | "limit" | "post";
type Status = ReturnType<typeof marketStatus>;
type Actions = ReturnType<typeof useActions>;
type Session = ReturnType<typeof useSession>;

const STATUS_TONE: Record<Status["state"], "up" | "down" | undefined> = { open: "up", "reduce-only": "down", locked: "down", halted: "down", "no-price": undefined };
const baseOf = (market: V2Market) => market.symbol.replace("-PERP", "");

export function V2Terminal() {
  const auth = useAppAuth();
  const identity = usePrivyIdentity();
  // The chosen wallet is read from at once and signs its own transactions (see ./signer).
  const owner = auth.walletAddress;
  const signer = useMemo(() => v2Signer(owner, identity), [owner, identity]);
  const signingReady = signer.address !== null;
  const [slippageBps, setSlippageBps] = useState(100);
  const [marketIndex, setMarketIndex] = useState(1);
  const market = V2_CONFIG.markets.find((m) => m.index === marketIndex) ?? V2_CONFIG.markets[0];
  const rollupState = useRollup(market.index, owner);
  const baseState = useBase(owner);
  const data = rollupState.data;
  const base = baseState.data;
  const refreshAll = useCallback(() => { void rollupState.refresh(); void baseState.refresh(); }, [rollupState, baseState]);
  const actions = useActions(signer, refreshAll);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000); return () => clearInterval(timer); }, []);
  const session = useSession(owner, now, actions);
  const history = useIndexHistory(market.symbol);
  const [interval, setIntervalIndex] = useState(1);

  const slot = data?.slots.get(market.index);
  const status = marketStatus(data?.market?.mode ?? 0, data?.market?.checkpointLock ?? 0, slot, now);
  // What the index service says about each market. The components that show it look their market up.
  const index = useIndexSummary();
  const epoch = data?.market?.bookEpoch ?? 0;
  const asks = useMemo(() => bookSide(data?.pages ?? [], ASK, epoch, owner ?? undefined), [data?.pages, epoch, owner]);
  const bids = useMemo(() => bookSide(data?.pages ?? [], BID, epoch, owner ?? undefined), [data?.pages, epoch, owner]);
  const summary = useMemo(() => accountSummary(data?.user ?? null, base?.receipt ?? null, data?.ticket ?? null, data?.slots ?? new Map()), [data, base?.receipt]);
  const positions = useMemo(() => positionViews(data?.user ?? null, data?.slots ?? new Map()), [data]);
  const orders = useMemo(() => (owner ? myOrders(data?.pages ?? [], epoch, owner) : []), [data?.pages, epoch, owner]);
  const myPosition = positions.find((p) => p.market === market.index)?.base ?? 0n;
  const available = summary.free + summary.pendingDeposit;
  const writes = V2_CONFIG.writes && signingReady;
  const tick = data?.market?.tickSize ?? 100n;
  const stale = !!rollupState.error || !data?.market || now * 1000 - data.fetchedAt > MAX_PRICE_AGE_SECONDS * 1000;

  // The index price the rollup trades on, appended to the history so the last candle is live.
  const indexPrice = shownPrice(slot, market.scale, now);
  const publishTime = slot ? Number(slot.publishTime) : 0;
  const points = useMemo(() => {
    const last = history.points[history.points.length - 1];
    return indexPrice !== null && last && publishTime > last.t ? [...history.points, { t: publishTime, price: indexPrice }] : history.points;
  }, [history.points, indexPrice, publishTime]);
  const candles = useMemo(() => candlesFromPoints(points, INTERVALS[interval].seconds), [points, interval]);
  const day = useMemo(() => windowStats(points), [points]);

  const fills = data?.fills;
  const book = useMemo<V3Book>(() => {
    const level = (l: Level) => ({ price: priceUsd(l.price, market.scale), size: sharesOf(l.quantity, market.scale) });
    return {
      bids: bids.map(level), asks: asks.map(level),
      trades: (fills ?? []).map((f) => ({ sequence: String(f.index), price: priceUsd(f.price, market.scale), size: sharesOf(f.quantity, market.scale), makerSeat: 0, takerSeat: 0, time: 0 })),
      positions: [], orders: [], domain: "er", updatedAt: null,
      status: fills === undefined ? "loading" : bids.length + asks.length === 0 ? "empty" : "live",
    };
  }, [bids, asks, fills, market.scale]);
  const own = useMemo(() => new Set([
    ...bids.filter((l) => l.mine > 0n).map((l) => `bid:${priceUsd(l.price, market.scale)}`),
    ...asks.filter((l) => l.mine > 0n).map((l) => `ask:${priceUsd(l.price, market.scale)}`),
  ]), [bids, asks, market.scale]);

  // Until the account is open and funded it sits above the ticket, so the next step is on screen.
  const setup = owner !== null && base != null && (!base.hasAccount || (summary.collateral === 0n && summary.pendingDeposit === 0n && positions.length === 0));
  const account = <Account key={owner} auth={auth} owner={owner} signingReady={signingReady} base={base} summary={summary} hasRollupAccount={data?.user != null} actions={actions} writes={writes} available={available} positions={positions} slots={data?.slots} now={now} />;

  // Every transaction shows as a toast while it is sent and for a few seconds after it lands.
  const toasts: TxToast[] = actions.log.filter((e) => e.status === "pending" || now * 1000 - e.at < 4_000).slice(0, 3).map((e) => ({
    id: e.id, ok: e.status !== "failed", pending: e.status === "pending", title: e.label,
    detail: e.status === "pending" ? `Sending to ${e.layer === "L1" ? "Solana" : "the rollup"}…` : e.status === "ok" ? `Confirmed in ${e.ms} ms ${e.layer === "L1" ? "on Solana" : "in the rollup"}` : e.error,
    href: e.signature ? explorerTx(e.signature, e.layer === "Rollup") : undefined,
  }));

  return (
    <div className="terminal flex min-h-screen flex-col xl:h-screen xl:overflow-hidden">
      <TopBar active="v2" auth={auth} />
      <MarketBar market={market} onSelect={setMarketIndex} price={indexPrice} day={day} status={status} loading={!data} slots={data?.slots} now={now}
        lastTrade={data?.market && data.market.lastTradePrice > 0n ? priceUsd(data.market.lastTradePrice, market.scale) : null}
        openInterest={data?.market ? sharesOf(data.market.openInterestLong, market.scale) : null} premiumBps={data?.market?.fundingPremiumBps ?? null} />
      {rollupState.error ? <p role="alert" className="shrink-0 border-b border-[var(--t-down)]/40 bg-[var(--t-down)]/10 px-3 py-1.5 text-[12px] text-[var(--t-down)]">Cannot read the rollup: {rollupState.error}</p> : null}
      <PriceFacts status={status} slot={slot} info={index.get(market.symbol) ?? null} now={now} />
      {data?.market ? <Notices status={status} info={index.get(market.symbol) ?? null} /> : null}

      <main id="main-content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none xl:flex-row">
        {/* Chart and the account tables. Owns the slack at xl; fixed height while stacked. */}
        <div className="tk-col order-2 flex min-h-0 min-w-0 flex-col xl:order-none xl:flex-1">
          <div className="h-[420px] shrink-0 overflow-hidden sm:h-[520px] xl:h-auto xl:min-h-0 xl:flex-1">
            <section className="market-panel h-full">
              <h1 className="sr-only">{market.symbol}</h1>
              <ChartView symbol={market.symbol} source="the Equinox Index" emptyHint="History builds from the index service, one sample a minute." candles={candles} error={history.error} loading={history.loading}
                resolutions={INTERVALS} resolutionIndex={interval} onResolution={setIntervalIndex} depth={book} />
            </section>
          </div>
          <Tables tick={tick} slippageBps={slippageBps} stale={stale} status={status.state} positions={positions} orders={orders} market={market.index} scale={market.scale} actions={actions} session={session} owner={owner} writes={writes} asks={asks} bids={bids} />
        </div>

        {/* Depth and the trades tape. */}
        <div className="tk-col order-3 flex h-[420px] w-full shrink-0 flex-col sm:h-[520px] xl:order-none xl:h-auto xl:w-[300px]">
          <OrderBookDisplay book={book} symbol={market.symbol} own={own} onPickPrice={(price) => window.dispatchEvent(new CustomEvent("eqv2:price", { detail: price }))} />
        </div>

        {/* Entry and the account. */}
        <div className="tk-col slim-scroll relative order-1 flex w-full shrink-0 flex-col xl:order-none xl:w-[340px] xl:overflow-y-auto">
          {setup ? account : null}
          <Ticket key={`${market.index}:${owner}`} slippageBps={slippageBps} onSlippage={setSlippageBps} stale={stale}
            market={market} owner={owner} status={status.state} signingReady={signingReady} slot={slot} tick={tick} lot={data?.market?.lotSize ?? 1n}
            asks={asks} bids={bids} available={available} position={myPosition} actions={actions} session={session} writes={writes} />
          {setup ? null : account}
        </div>
      </main>

      {/* What a trader should know about this devnet market and cannot read off the numbers. */}
      <section aria-label="About this market" className="flex shrink-0 flex-col gap-0.5 border-t border-[var(--t-border)] px-4 py-1.5 text-[11.5px] leading-snug text-[var(--t-text-2)]">
        <p data-testid="liquidity-note">{LIQUIDITY_RULE} {myPosition === 0n ? "All open interest belongs to operator test wallets." : "Open interest is yours and operator test wallets'."}</p>
        <p data-testid="liquidation-note">{LIQUIDATION_RULE}</p>
      </section>
      <section aria-label="Equinox status" className="flex min-h-[32px] shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 border-t border-[var(--t-border)] px-4 py-1 text-[12px] text-[var(--t-text-3)]">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${status.state === "open" ? "bg-[var(--t-up)]" : "bg-[var(--t-text-2)]"}`} />
          <span className={status.state === "open" ? "text-[var(--t-up)]" : "text-[var(--t-text-2)]"}>{status.state === "open" ? "Index price live in the rollup" : status.label}</span>
        </span>
        <span data-testid="test-funds">Solana devnet · test funds</span>
        <span className="hidden md:inline">Wallet: <span className="text-[var(--t-text-2)]">{owner ? "signed in" : "signed out"}</span></span>
        <span className="hidden lg:inline">One vault · cross margin · book in a MagicBlock rollup</span>
        <div className="ml-auto hidden items-center gap-4 sm:flex">
          <a href="https://docs.magicblock.gg/" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[var(--t-text)]">MagicBlock</a>
          <a href={indexDashboardUrl(market.symbol)} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[var(--t-text)]">Equinox Index</a>
          <a href={ARCHITECTURE_URL} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[var(--t-text)]">How v2 works</a>
        </div>
      </section>
      <TxToasts toasts={toasts} />
    </div>
  );
}

/**
 * Where the price comes from and how old it is, on one line that wraps on a phone. Two ages, side
 * by side: the keeper stamps its own post time on the board, whatever the age of the issuers'
 * quotes behind the index.
 */
function PriceFacts({ status, slot, info, now }: { status: Status; slot: PriceSlot | undefined; info: IndexInfo | null; now: number }) {
  const fact = "text-[var(--t-text)]";
  return (
    <p className="tnum shrink-0 border-b border-[var(--t-border)] px-3 py-1 text-[11.5px] leading-snug text-[var(--t-text-2)]">
      Index price on the rollup&apos;s price board: keeper posted{" "}
      <span data-testid="board-age" className={status.stale ? "text-[var(--t-down)]" : fact} title={`When the keeper last posted this price. The program takes no new position on a post older than ${MAX_PRICE_AGE_SECONDS} s.`}>{status.ageS === null ? "nothing yet" : `${formatAge(status.ageS)} ago`}</span>
      {" · issuer quotes "}
      <span data-testid="issuer-age" className={fact} title="Age of the oldest issuer quote the index used, from the Equinox Index service (CoinGecko's last update time).">{info?.asOf ? `${formatAge(Math.max(0, now - info.asOf))} old` : "of unknown age"}</span>
      {" · confidence "}
      <span data-testid="confidence" className={fact} title={boardConfidenceLags(status, info)
        ? "The board's figure is the last confidence the keeper posted, shown with its age. A figure before it is the Equinox Index service's, as a share of its price. The program refuses a post above 1%."
        : "The board's confidence as a share of the price. Margin rises with it, and the program refuses a post above 1%. What it measures comes from the Equinox Index service."}>{slot && slot.price > 0n ? confidenceLabel(slot, info, status) : "—"}</span>
      {" · "}
      {/* On this line because it wraps: the stats strip above scrolls sideways and cut the credit off. */}
      <a data-testid="coingecko-credit" href={COINGECKO_URL} target="_blank" rel="noopener noreferrer" className={`whitespace-nowrap underline underline-offset-2 ${fact}`}>{COINGECKO_CREDIT}</a>
    </p>
  );
}

/** Why the market is not simply open. Not a live region: the age in a notice changes every second. */
function Notices({ status, info }: { status: Status; info: IndexInfo | null }) {
  return marketNotices(status, info).map((notice) => (
    <p key={notice.slice(0, 24)} data-testid="market-notice" className="shrink-0 border-b border-[var(--t-warn)]/40 bg-[var(--t-warn)]/10 px-3 py-1.5 text-[12px] leading-snug text-[var(--t-warn)]">{notice}</p>
  ));
}

function Stat({ label, value, tone, hint, testId }: { label: string; value: string; tone?: "up" | "down"; hint?: string; testId?: string }) {
  const color = tone === "up" ? "text-[var(--t-up)]" : tone === "down" ? "text-[var(--t-down)]" : "text-[var(--t-text)]";
  return (
    <div className="flex shrink-0 flex-col justify-center gap-0.5" title={hint}>
      <span className="text-[10.5px] leading-none text-[var(--t-text-3)]">{label}</span>
      <span data-testid={testId} className={`tnum text-[13px] font-medium leading-none ${color}`}>{value}</span>
    </div>
  );
}

function MarketPicker({ market, onSelect, slots, now }: { market: V2Market; onSelect: (index: number) => void; slots: ReadonlyMap<number, PriceSlot> | undefined; now: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`Market: ${marketPair(market.symbol)} perpetual. Change market`} onClick={() => setOpen((v) => !v)}
        className="flex h-9 items-center gap-2 rounded-[6px] px-2 transition-colors hover:bg-[var(--t-surface-3)]">
        <MarketIcon symbol={market.symbol} size={28} />
        <span className="flex flex-col items-start leading-none">
          <span className="flex items-center gap-1.5 text-[16px] font-semibold tracking-tight text-[var(--t-text)]">
            {marketPair(market.symbol)}
            <span className="rounded bg-[var(--t-surface-3)] px-1 py-px text-[9.5px] font-semibold tracking-normal text-[var(--t-text-2)]">PERP</span>
          </span>
          <span className="mt-0.5 text-[11px] text-[var(--t-text-3)]"><span className="hidden sm:inline">{market.name} perpetual · cross margin · </span>settles in test USDC</span>
        </span>
        <ChevronDown className={`h-4 w-4 text-[var(--t-text-2)] transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={1.75} />
      </button>
      {open && (
        <ul role="listbox" aria-label="Markets" className="rise-in absolute left-0 top-[calc(100%+6px)] z-40 w-[280px] overflow-hidden rounded-[8px] border border-[var(--t-border)] bg-[var(--t-surface)] py-1 shadow-2xl">
          {V2_CONFIG.markets.map((m) => {
            // The mode and price age of every market come from the one price board read.
            const slot = slots?.get(m.index);
            const listed = slot ? marketStatus(slot.mode, 0, slot, now) : null;
            return (
              <li key={m.symbol} role="option" aria-selected={m.index === market.index}>
                <button type="button" onClick={() => { onSelect(m.index); setOpen(false); }} className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-[var(--t-surface-3)]">
                  <MarketIcon symbol={m.symbol} size={28} />
                  <span className="flex flex-1 flex-col">
                    <span className="text-[13px] font-semibold text-[var(--t-text)]">{marketPair(m.symbol)} <span className="text-[10.5px] font-medium text-[var(--t-text-3)]">perp</span></span>
                    <span className="text-[11px] text-[var(--t-text-3)]">{m.name} · Equinox Index · cross margin</span>
                    {listed ? <span data-testid="market-mode" className={`text-[11px] ${listed.state === "open" ? "text-[var(--t-up)]" : "text-[var(--t-warn)]"}`}>{listed.label}</span> : null}
                  </span>
                  {m.index === market.index ? <Check className="h-3.5 w-3.5 text-[var(--t-up)]" /> : <span className="w-3.5" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Full-width market header, as on the v1 terminal: picker, index price, its move and the market's facts. */
function MarketBar({ market, onSelect, price, day, status, loading, slots, now, lastTrade, openInterest, premiumBps }: {
  market: V2Market; onSelect: (index: number) => void; price: number | null; day: ReturnType<typeof windowStats>; status: Status; loading: boolean;
  slots: ReadonlyMap<number, PriceSlot> | undefined; now: number;
  lastTrade: number | null; openInterest: number | null; premiumBps: bigint | null;
}) {
  const text = price === null ? "—" : price.toFixed(2);
  const priceRef = useNumericTint(price ?? 0, text);
  const up = day ? day.change >= 0 : null;
  const span = `${day?.hours ?? 24}h`;
  return (
    <section aria-label="Market summary" className="flex h-[56px] shrink-0 items-center gap-3 border-b border-[var(--t-border)] px-3 sm:gap-5">
      <MarketPicker market={market} onSelect={onSelect} slots={slots} now={now} />
      <div className="flex shrink-0 items-baseline gap-2.5">
        <span ref={priceRef} data-testid="index-price" className={`tnum text-[22px] font-semibold leading-none tracking-tight ${price === null ? "text-[var(--t-text-3)]" : up === null ? "text-[var(--t-text)]" : up ? "text-[var(--t-up)]" : "text-[var(--t-down)]"}`}>{text}</span>
        {day && up !== null && (
          <span className={`tnum hidden text-[12px] font-medium sm:inline ${up ? "text-[var(--t-up)]" : "text-[var(--t-down)]"}`}>
            {up ? "+" : "−"}${Math.abs(day.change).toFixed(2)} ({up ? "+" : "−"}{Math.abs(day.changePct).toFixed(2)}%)
          </span>
        )}
      </div>
      <div className="hidden h-7 w-px shrink-0 bg-[var(--t-border)] sm:block" />
      <div role="group" aria-label="Market stats" tabIndex={0} className="flex min-w-0 items-center gap-6 overflow-x-auto [scrollbar-width:none]">
        <Stat label={`${span} High`} value={day ? day.high.toFixed(2) : "—"} />
        <Stat label={`${span} Low`} value={day ? day.low.toFixed(2) : "—"} />
        <Stat label="Market" value={loading ? "—" : status.label} tone={loading ? undefined : STATUS_TONE[status.state]} hint="The market's mode and the age of its price, read from the rollup." testId="market-status" />
        <Stat label="Last trade" value={lastTrade === null ? "—" : lastTrade.toFixed(2)} />
        <Stat label="Open interest" value={openInterest === null ? "—" : `${formatShares(openInterest)} shares`} />
        <Stat label="Funding / 8h" value={premiumBps === null ? "—" : `${(Number(premiumBps) / 100).toFixed(2)}%`} tone={premiumBps === null || premiumBps === 0n ? undefined : premiumBps > 0n ? "down" : "up"} />
        <div className="flex shrink-0 flex-col justify-center gap-0.5">
          <span className="text-[10.5px] leading-none text-[var(--t-text-3)]">Price source</span>
          <a href={indexDashboardUrl(market.symbol)} target="_blank" rel="noopener noreferrer" className="text-[13px] font-medium leading-none text-[var(--t-text)] underline decoration-[var(--t-text-3)] underline-offset-2">Equinox Index</a>
        </div>
      </div>
      <span className="ml-auto hidden shrink-0 lg:block" title="One vault, cross-margin accounts, an order book that lives in a MagicBlock rollup. Test funds only."><span className="tk-chip">v2 · devnet</span></span>
    </section>
  );
}

function Ticket({ slippageBps, onSlippage, stale, market, owner, status, signingReady, slot, tick, lot, asks, bids, available, position, actions, session, writes }: {
  slippageBps: number; onSlippage: (bps: number) => void; stale: boolean;
  market: V2Market; owner: string | null; status: Status["state"]; signingReady: boolean;
  slot: PriceSlot | undefined; tick: bigint; lot: bigint; asks: Level[]; bids: Level[]; available: bigint;
  position: bigint; actions: Actions; session: Session; writes: boolean;
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [kind, setKind] = useState<Kind>("market");
  const [price, setPrice] = useState("");
  const [size, setSize] = useState("");
  useEffect(() => {
    // A click on a book level: use its price, on a limit order.
    const pick = (event: Event) => { setPrice(String((event as CustomEvent<number>).detail)); setKind((k) => (k === "market" ? "limit" : k)); };
    window.addEventListener("eqv2:price", pick);
    return () => window.removeEventListener("eqv2:price", pick);
  }, []);

  const isMarket = kind === "market";
  const sideCode = side === "buy" ? BID : ASK;
  const quantity = lotsFromShares(size, market.scale, lot);
  const opposite = side === "buy" ? asks : bids;
  const touch = opposite[0]?.price;
  const limit = isMarket ? marketLimit(touch, sideCode, tick, slippageBps) : priceFromUsd(price, market.scale, tick, sideCode);
  const mark = slot && slot.price > 0n ? slot.price : null;
  const marginBps = slot ? initialMarginBps(slot) : 1000n;
  const immediate = isMarket || status === "reduce-only";
  const preview = quantity && limit && !stale ? previewOrder(opposite, sideCode, limit, quantity, owner, kind === "post") : null;
  const input = {
    side: sideCode, price: limit, quantity, mark, imrBps: marginBps, free: available, position, status,
    filled: preview?.filled, resting: immediate ? 0n : preview?.remaining,
  };
  // Checked before the book: a market closed to new positions may well have an empty one.
  const closed = owner ? reduceOnlyRefusal(status, sideCode, position) : null;
  const problem = stale ? "Waiting for a fresh order book."
    : closed ? closed
    : isMarket && !touch ? "No orders on this side. Try a limit order."
    : isMarket && !limit ? "No valid price at this slippage."
    : !isMarket && price && !limit ? "Enter a valid limit price."
    : size && !quantity ? `Invalid size. Minimum ${formatShares(sharesOf(lot, market.scale))} shares.`
    : preview?.error ?? (status === "reduce-only" && preview?.filled === 0n ? "Reduce-only orders must take existing liquidity."
      : owner ? orderProblem(input) : null);
  const missing = problem === "Enter a price." || problem === "Enter a size." ? problem.slice(0, -1) : null;
  const margin = preview && !preview.error ? orderMargin(input) : null;
  const digits = (tick * 100n) % BigInt(market.scale) === 0n ? 2 : 4;
  const money = (atoms: bigint) => formatUsd(priceUsd(atoms, market.scale), digits);
  const shares = (lots: bigint) => formatShares(sharesOf(lots, market.scale));
  const disabled = !writes || actions.busy || !!problem || !preview;
  const submit = () => {
    if (disabled || !owner || !limit || !quantity) return;
    const code = isMarket ? v2.ORDER_IOC : kind === "post" ? v2.ORDER_POST_ONLY : v2.ORDER_LIMIT;
    void session.trade(`${side === "buy" ? "Buy" : "Sell"} ${sharesOf(quantity, market.scale)} ${market.name}`, async (who) => [
      await v2.ix.placeOrder({ ...who, index: market.index, side: sideCode, kind: code, stp: v2.STP_ABORT, price: limit, quantity, clientOrderId: BigInt(Date.now()) }),
    ]).then((ok) => { if (ok) setSize(""); });
  };
  const buyLabel = isMarket ? "Buy" : "Long";
  const sellLabel = isMarket ? "Sell" : "Short";

  return (
    <section aria-label="Place order" className="order-panel flex flex-col border-b border-[var(--t-border)] bg-[var(--t-bg)]">
      <div className="tk-head gap-4" role="tablist" aria-label="Order type">
        {([["market", "Market"], ["limit", "Limit"], ["post", "Post-only"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={kind === id} className="tk-tab" onClick={() => setKind(id)}>{label}</button>
        ))}
        <span className="ml-auto whitespace-nowrap text-[11px] text-[var(--t-text-3)]">Cross margin</span>
      </div>

      <div className="flex flex-col gap-3 p-3">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Order direction">
          {(["buy", "sell"] as const).map((s) => {
            const on = side === s;
            const long = s === "buy";
            return (
              <button key={s} type="button" onClick={() => setSide(s)} aria-pressed={on}
                className={`flex h-[44px] items-center justify-center rounded-[4px] border text-[14px] font-medium transition-colors ${FOCUS} ${
                  on
                    ? long ? "border-[var(--t-up)] bg-[rgba(34,197,94,0.12)] text-[var(--t-up)]" : "border-[var(--t-down)] bg-[rgba(239,68,68,0.12)] text-[var(--t-down)]"
                    : "border-[var(--t-border-strong)] bg-[var(--t-surface)] text-[var(--t-text-2)] hover:text-[var(--t-text)]"
                }`}>
                <span className="flex flex-col items-center leading-tight">
                  <span>{long ? buyLabel : sellLabel}</span>
                  <span className="text-[10px] font-normal">{isMarket ? (long ? "takes the best ask now" : "hits the best bid now") : long ? "profits if price rises" : "profits if price falls"}</span>
                </span>
              </button>
            );
          })}
        </div>

        {isMarket ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2" role="group" aria-label="Maximum slippage">
              <span className={LABEL}>Max slippage</span>
              <div className="grid grid-cols-3 gap-1">
                {SLIPPAGE_OPTIONS.map((bps) => (
                  <button key={bps} type="button" aria-pressed={bps === slippageBps} onClick={() => onSlippage(bps)}
                    className={`${CHIP} min-w-[46px] aria-pressed:border-[var(--t-up)] aria-pressed:text-[var(--t-up)]`}>{bps / 100}%</button>
                ))}
              </div>
            </div>
            <div className="tnum flex justify-between gap-2 text-[12px] text-[var(--t-text-2)]">
              <span>Best {side === "buy" ? "ask" : "bid"} {touch && !stale ? money(touch) : "—"}</span>
              <span>{side === "buy" ? "Max buy" : "Min sell"} {limit && !stale ? money(limit) : "—"}</span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="v2-price" className={LABEL}>Limit price</label>
            <div className="relative">
              <input id="v2-price" type="number" step={priceUsd(tick, market.scale)} inputMode="decimal" placeholder={mark ? priceUsd(mark, market.scale).toFixed(digits) : "0.00"} value={price} onChange={(e) => setPrice(e.target.value)} className={INPUT} />
              <span className={SUFFIX}>USD</span>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="v2-size" className={LABEL}>Size</label>
            <span className="tnum text-[11.5px] text-[var(--t-text-3)]">{owner ? `${formatTestUsdc(usd(available))} test USDC available` : `${shares(lot)} share minimum`}</span>
          </div>
          <div className="relative">
            <input id="v2-size" type="number" step={sharesOf(lot, market.scale)} inputMode="decimal" placeholder="0.00" value={size} onChange={(e) => setSize(e.target.value)} className={INPUT} />
            <span className={SUFFIX}>shares</span>
          </div>
          <div className="grid grid-cols-4 gap-1">{["0.1", "0.5", "1", "5"].map((s) => <button key={s} type="button" className={CHIP} onClick={() => setSize(s)}>{s}</button>)}</div>
        </div>

        <dl className="tnum text-[12px] text-[var(--t-text)] [&_dd]:ml-auto [&_dd]:max-w-full [&_dd]:break-all">
          <div className={ROW}><dt className={LABEL}>Order size</dt><dd>{quantity ? `${shares(quantity)} ${baseOf(market)}` : "—"}</dd></div>
          {!isMarket ? <div className={ROW}><dt className={LABEL}>Order price</dt><dd>{limit ? money(limit) : "—"}</dd></div> : null}
          {kind !== "post" ? <>
            <div className={ROW}><dt className={LABEL}>Expected fill</dt><dd>{preview ? `${shares(preview.filled)} shares` : "—"}</dd></div>
            <div className={ROW}><dt className={LABEL}>Average price</dt><dd>{preview?.filled ? formatUsd(Number(preview.quote) / Number(preview.filled) / market.scale, digits) : "—"}</dd></div>
            <div className={ROW}><dt className={LABEL}>{immediate ? "Unfilled · cancels" : "Unfilled · rests"}</dt><dd>{preview && !preview.error ? `${shares(preview.remaining)} shares` : "—"}</dd></div>
          </> : null}
          <div className={ROW}><dt className={LABEL}>Notional at limit</dt><dd>{limit && quantity ? `${formatTestUsdc(usd(limit * quantity))} test USDC` : "—"}</dd></div>
          <div className={ROW}><dt className={LABEL}>Extra margin ({Number(marginBps) / 100}%)</dt><dd>{margin === null ? "—" : `${formatTestUsdc(usd(margin))} test USDC`}</dd></div>
        </dl>
        {kind !== "post" && !problem ? <p className="text-[11.5px] text-[var(--t-text-3)]">Estimates use the current book. Fills may change.</p> : null}
        {problem && !missing ? <p role="status" className="text-[11.5px] text-[var(--t-warn)]">{problem}</p> : null}
        {!V2_CONFIG.writes ? <p className="text-[11.5px] text-[var(--t-text-2)]">Orders are switched off on this deployment.</p> : null}
        {V2_CONFIG.writes && owner && !signingReady ? <p className="text-[11.5px] text-[var(--t-text-2)]">Finishing sign-in…</p> : null}
        {owner ? (
          <button type="button" onClick={submit} disabled={disabled}
            className={`h-[38px] min-h-[38px] w-full rounded-[6px] text-[14px] font-semibold transition-colors ${FOCUS} ${
              disabled ? "cursor-not-allowed bg-[var(--t-surface-3)] text-[var(--t-text-2)]" : side === "buy" ? "bg-[var(--t-up-3)] text-[var(--t-on-fill)] hover:bg-[var(--t-up-2)]" : "bg-[var(--t-down-3)] text-[var(--t-on-fill)] hover:bg-[var(--t-down-2)]"
            }`}>
            {actions.busy ? <span className="inline-flex items-center justify-center gap-2"><Spinner className="h-4 w-4" /> Sending…</span> : missing ?? `${side === "buy" ? "Buy" : "Sell"} ${market.name}`}
          </button>
        ) : (
          <button type="button" className={BUTTON_PRIMARY} onClick={openWalletDrawer}>Sign in to trade</button>
        )}
        {owner && writes ? (
          <div className="flex items-center justify-between gap-2 border-t border-[var(--t-surface-2)] pt-2.5 text-[11.5px] leading-snug text-[var(--t-text-2)]" data-testid="session-control">
            {session.active && session.expiresAt
              ? <span className="flex items-center gap-1.5"><span aria-hidden className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--t-up)]" />One-click trading on until {new Date(session.expiresAt * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
              : <span>One-click trading: approve once, then orders and cancels skip the wallet. It cannot withdraw.</span>}
            <button type="button" className={BUTTON_SMALL} disabled={actions.busy} onClick={() => void (session.active ? session.end() : session.start())}>{session.active ? "End" : "Enable"}</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Account({ auth, owner, signingReady, base, summary, hasRollupAccount, actions, writes, available, positions, slots, now }: {
  auth: ReturnType<typeof useAppAuth>; owner: string | null; signingReady: boolean; base: import("./chain").Base | null; summary: ReturnType<typeof accountSummary>;
  hasRollupAccount: boolean; actions: Actions; writes: boolean; available: bigint;
  positions: ReturnType<typeof positionViews>; slots: ReadonlyMap<number, PriceSlot> | undefined; now: number;
}) {
  // A stale price in any market the account holds freezes its withdrawals (custody.rs, `StalePrice`).
  const frozenBy = staleHoldings(positions, slots ?? new Map(), now).map((held) => V2_CONFIG.markets.find((m) => m.index === held)?.name ?? `market ${held}`);
  const [deposit, setDeposit] = useState("");
  const [withdraw, setWithdraw] = useState("");
  const [faucet, setFaucet] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });
  const frame = (body: ReactNode, action?: ReactNode) => (
    <section aria-label="Your account" className="flex flex-col border-b border-[var(--t-border)] bg-[var(--t-bg)]">
      <div className="tk-head justify-between"><h2 className={SECTION_TITLE}>Account</h2>{action}</div>
      <div className="flex flex-col gap-3 p-3">{body}</div>
    </section>
  );
  if (!owner) return frame(<>
    <p className="text-[12px] leading-relaxed text-[var(--t-text-2)]">Sign in with Phantom, Solflare or Backpack on devnet. A wallet is your account, and collateral stays in the program vault on Solana. The funds here are devnet test tokens with no value.</p>
    <button type="button" className={BUTTON} onClick={openWalletDrawer}>Sign in</button>
  </>);
  if (!base) return frame(<p className="flex items-center gap-2 text-[12px] text-[var(--t-text-2)]"><Spinner className="h-3.5 w-3.5" /> Reading your balances…</p>);
  const depositAtoms = usdcAtoms(deposit);
  const withdrawAtoms = usdcAtoms(withdraw);
  const mint = address(base.mint);
  const lowSol = base.sol < LOW_SOL_LAMPORTS;
  const claim = async () => {
    setFaucet({ busy: true, message: null });
    const result = await requestTestFunds(auth, owner, "v2");
    setFaucet({ busy: false, message: result.message });
  };
  // Label first, value second: the live checks read the second span of a tile.
  const tile = (label: string, value: string, hint: string, tone = "text-[var(--t-text)]") => (
    <div data-stat={label} className="flex min-w-0 flex-col gap-0.5 rounded-[4px] border border-[var(--t-border)] bg-[var(--t-surface)] px-2.5 py-2">
      <span className="text-[11px] leading-none text-[var(--t-text-3)]">{label}</span>
      <span className={`tnum truncate text-[15px] font-semibold leading-tight ${tone}`}>{value}</span>
      <span className="truncate text-[10.5px] leading-none text-[var(--t-text-3)]">{hint}</span>
    </div>
  );
  const getFunds = V2_CONFIG.faucet && writes ? (
    <button type="button" className={BUTTON_SMALL} disabled={faucet.busy} title="1,000 test USDC, and SOL for fees if you are low, once a day." onClick={() => void claim()}>{faucet.busy ? "Sending…" : "Get test funds"}</button>
  ) : undefined;
  const wallet = <>
    <div className="grid grid-cols-2 gap-2">
      {tile("Wallet USDC", formatTestUsdc(usd(base.usdc)), "Test USDC in your wallet")}
      {tile("Wallet SOL", `${(Number(base.sol) / 1e9).toFixed(3)} SOL`, "For network fees")}
    </div>
    <p role="status" className={faucet.message ? "text-[11.5px] leading-relaxed text-[var(--t-text-2)]" : "sr-only"}>{faucet.message}</p>
  </>;
  if (!base.hasAccount) return frame(<>
    {wallet}
    <p className="text-[12px] leading-relaxed text-[var(--t-text-2)]">Open your trading account once. It costs about 0.01 SOL of rent and delegation deposits, most of it returned when you close the account.</p>
    {!signingReady ? <p className="text-[11.5px] text-[var(--t-text-2)]">Finishing sign-in…{auth.authError ? ` ${auth.authError}` : ""}</p> : null}
    {lowSol ? <p className="text-[11.5px] text-[var(--t-warn)]">You need about 0.01 devnet SOL. Press Get test funds, or use <a className="underline" href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>.</p> : null}
    <button type="button" className={BUTTON_PRIMARY} disabled={!writes || actions.busy || lowSol}
      onClick={() => void actions.run("Open trading account", "L1", async () => [await v2.ix.openAccount({ owner: address(owner), rollup })])}>
      {actions.busy ? "Opening…" : "Open trading account"}
    </button>
  </>, getFunds);
  const amountProblem = (deposit && !depositAtoms) || (withdraw && !withdrawAtoms) ? "Enter a positive USDC amount with up to six decimals."
    : depositAtoms !== null && depositAtoms > base.usdc ? "That is more than your wallet holds."
    : withdrawAtoms !== null && withdrawAtoms > available ? "That is more than is available." : null;
  return frame(<>
    {wallet}
    <h3 className={`${SECTION_TITLE} mt-1`}>Trading account · test USDC</h3>
    <div className="grid grid-cols-2 gap-2">
      {tile("Available", formatTestUsdc(usd(available)), "Free to trade or withdraw")}
      {tile("Margin in use", formatTestUsdc(usd(summary.margin)), "Positions and orders")}
      {tile("Collateral", formatTestUsdc(usd(summary.collateral)), "In the vault on Solana")}
      {tile("Unrealised PnL", formatTestUsdc(usd(summary.pnl)), "At the index price", summary.pnl > 0n ? "text-[var(--t-up)]" : summary.pnl < 0n ? "text-[var(--t-down)]" : undefined)}
      {tile("Withdrawn", formatTestUsdc(usd(summary.paid)), "Paid to your wallet")}
      {summary.pendingDeposit > 0n ? tile("Deposit pending", formatTestUsdc(usd(summary.pendingDeposit)), "Credited by your next order") : null}
      {summary.withdrawing > 0n ? tile("Payout pending", formatTestUsdc(usd(summary.withdrawing)), "To be paid on Solana") : null}
    </div>
    {summary.withdrawing > 0n ? <p data-testid="payout-note" className="text-[11.5px] leading-relaxed text-[var(--t-text-2)]">{PAYOUT_RULE}</p> : null}
    <div className="grid grid-cols-2 gap-2">
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="v2-deposit" className={LABEL}>Deposit (L1)</label>
        <div className="relative"><input id="v2-deposit" type="number" inputMode="decimal" step="0.000001" placeholder="0" value={deposit} onChange={(e) => setDeposit(e.target.value)} className={INPUT} /><span className={SUFFIX}>USDC</span></div>
        <button type="button" className={BUTTON} disabled={!writes || actions.busy || !depositAtoms || depositAtoms > base.usdc}
          onClick={() => void actions.run(`Deposit ${deposit} USDC`, "L1", async () => [await v2.ix.deposit({ owner: address(owner), mint, amount: depositAtoms! })]).then((ok) => ok && setDeposit(""))}>
          Deposit
        </button>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="v2-withdraw" className={LABEL}>Withdraw <InfoTip text={`Debits your collateral in the rollup at once. ${PAYOUT_RULE}`} /></label>
        <div className="relative"><input id="v2-withdraw" type="number" inputMode="decimal" step="0.000001" placeholder="0" value={withdraw} onChange={(e) => setWithdraw(e.target.value)} className={INPUT} /><span className={SUFFIX}>USDC</span></div>
        <button type="button" className={BUTTON} disabled={!writes || actions.busy || !hasRollupAccount || !withdrawAtoms || withdrawAtoms > available || frozenBy.length > 0}
          onClick={() => void actions.run(`Withdraw ${withdraw} USDC`, "Rollup", async () => [await v2.ix.requestWithdrawal({ owner: address(owner), mint, amount: withdrawAtoms!, rollup })]).then((ok) => ok && setWithdraw(""))}>
          Withdraw
        </button>
      </div>
    </div>
    {amountProblem ? <p className="text-[11.5px] text-[var(--t-warn)]">{amountProblem}</p> : null}
    {frozenBy.length > 0 ? <p data-testid="withdraw-frozen" className="text-[11.5px] leading-relaxed text-[var(--t-warn)]">Withdrawals wait: you hold a position in {frozenBy.join(" and ")}, whose index price is stale. They resume when the keeper posts a fresh price.</p> : null}
  </>, getFunds);
}

/** Positions, resting orders and the activity log, under the chart. */
function Tables({ status, stale, tick, slippageBps, positions, orders, market, scale, actions, session, owner, writes, asks, bids }: {
  status: Status["state"]; stale: boolean; tick: bigint; slippageBps: number;
  positions: ReturnType<typeof positionViews>; orders: ReturnType<typeof myOrders>; market: number; scale: number; actions: Actions; session: Session; owner: string | null; writes: boolean;
  asks: Level[]; bids: Level[];
}) {
  const [tab, setTab] = useState<"positions" | "orders" | "activity">("positions");
  const cell = "px-3 py-1.5 text-[12px] tnum";
  const head = "sticky top-0 bg-[var(--t-bg)] px-3 py-1.5 text-left text-[11px] font-normal text-[var(--t-text-3)]";
  const empty = (text: string) => <p className="flex h-full min-h-[88px] items-center justify-center px-4 text-center text-[12px] text-[var(--t-text-2)]">{text}</p>;
  const nameOf = (index: number) => V2_CONFIG.markets.find((m) => m.index === index)?.name ?? `Market ${index}`;
  const closeButton = (p: (typeof positions)[number]) => {
    if (!owner || !p.base) return null;
    const side = p.base > 0n ? ASK : BID;
    const opposite = side === ASK ? bids : asks;
    const price = marketLimit(opposite[0]?.price, side, tick, slippageBps);
    const quantity = p.base < 0n ? -p.base : p.base;
    const problem = p.market !== market ? "Select this market to close it."
      : stale ? "Waiting for a fresh order book."
      : status !== "open" && status !== "reduce-only" ? "Trading is unavailable."
      : !price ? "No orders to close against."
      : previewOrder(opposite, side, price, quantity, owner).error;
    const close = () => {
      if (!price || problem || !writes || actions.busy) return;
      void session.trade(`Close ${nameOf(p.market)}`, async (who) => [
        await v2.ix.placeOrder({ ...who, index: p.market, side, kind: v2.ORDER_IOC, stp: v2.STP_ABORT, price, quantity, clientOrderId: BigInt(Date.now()) }),
      ]);
    };
    return <button type="button" className={BUTTON_DANGER} disabled={!writes || actions.busy || !!problem}
      title={problem ?? `Close at up to ${slippageBps / 100}% slippage. May fill partially.`} onClick={close}>Close</button>;
  };
  const tabs = [
    ["positions", `Positions${positions.length ? ` (${positions.length})` : ""}`],
    ["orders", `Open orders${orders.length ? ` (${orders.length})` : ""}`],
    ["activity", "Activity"],
  ] as const;
  return (
    <section aria-label="Your positions, orders and activity" className="flex shrink-0 flex-col border-t border-[var(--t-border)] xl:h-[248px]">
      <div className="tk-head gap-4" role="tablist" aria-label="Account tables">
        {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="tk-tab" onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div className="slim-scroll max-h-[320px] min-h-0 flex-1 overflow-auto xl:max-h-none">
        {tab === "positions" ? (positions.length === 0 ? empty(owner ? "No open position. Buy or sell to open one." : "Sign in to see your positions.") : (
          <table className="w-full min-w-[560px]">
            <thead><tr>{["Market", "Size", "Entry", "Index", "PnL", ""].map((h) => <th key={h} className={head}>{h}</th>)}</tr></thead>
            <tbody>{positions.map((p) => {
              const s = V2_CONFIG.markets.find((m) => m.index === p.market)?.scale ?? scale;
              return (
                <tr key={p.market} className="rise-in border-t border-[var(--t-surface-2)]" data-testid="position-row">
                  <td className={cell}>{nameOf(p.market)}</td>
                  <td className={`${cell} ${p.base > 0n ? "text-[var(--t-up)]" : p.base < 0n ? "text-[var(--t-down)]" : ""}`}>{p.base === 0n ? "—" : `${p.base > 0n ? "Long" : "Short"} ${formatShares(Math.abs(sharesOf(p.base, s)))}`}</td>
                  <td className={cell}>{p.averagePrice === null ? "—" : formatUsd(priceUsd(p.averagePrice, s))}</td>
                  <td className={cell}>{p.mark === null ? "—" : formatUsd(priceUsd(p.mark, s))}</td>
                  <td className={`${cell} ${p.pnl > 0n ? "text-[var(--t-up)]" : p.pnl < 0n ? "text-[var(--t-down)]" : ""}`}>{formatTestUsdc(usd(p.pnl))}</td>
                  <td className={`${cell} text-right`}>{closeButton(p)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        )) : null}
        {tab === "orders" ? (orders.length === 0 ? empty("No resting orders. Limit orders you post show up here until they fill.") : (
          <table className="w-full min-w-[480px]">
            <thead><tr>{["Side", "Price", "Size", ""].map((h) => <th key={h} className={head}>{h}</th>)}</tr></thead>
            <tbody>{orders.map((o) => (
              <tr key={`${o.side}${o.sequence}`} className="rise-in border-t border-[var(--t-surface-2)]" data-testid="open-order-row">
                <td className={`${cell} ${o.side === BID ? "text-[var(--t-up)]" : "text-[var(--t-down)]"}`}>{o.side === BID ? "Buy" : "Sell"}</td>
                <td className={cell}>{formatUsd(priceUsd(o.price, scale))}</td>
                <td className={cell}>{formatShares(sharesOf(o.quantity, scale))}</td>
                <td className={`${cell} text-right`}><button type="button" className={BUTTON_DANGER} disabled={!writes || actions.busy}
                  onClick={() => owner && void session.trade("Cancel order", async (who) => [await v2.ix.cancelOrder({ ...who, index: market, side: o.side, sequence: o.sequence, price: o.price })])}>Cancel</button></td>
              </tr>
            ))}</tbody>
          </table>
        )) : null}
        {tab === "activity" ? (actions.log.length === 0 ? empty("Every transaction you send is listed here with how long it took.") : (
          <ul>{actions.log.map((e) => <ActivityRow key={e.id} entry={e} />)}</ul>
        )) : null}
      </div>
    </section>
  );
}

function ActivityRow({ entry }: { entry: LogEntry }) {
  const tone = entry.status === "ok" ? "text-[var(--t-up)]" : entry.status === "failed" ? "text-[var(--t-down)]" : "text-[var(--t-text-2)]";
  return (
    <li className="rise-in flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--t-surface-2)] px-3 py-1.5 text-[12px] last:border-b-0" data-testid="activity-row" data-status={entry.status}>
      <span className={`flex w-[58px] shrink-0 items-center gap-1.5 font-medium ${tone}`}>
        <span aria-hidden className={`h-1.5 w-1.5 rounded-full bg-current ${entry.status === "pending" ? "animate-pulse" : ""}`} />
        {entry.status === "pending" ? "Sending" : entry.status === "ok" ? "Done" : "Failed"}
      </span>
      <span className="font-medium text-[var(--t-text)]">{entry.label}</span>
      <span className="tk-chip">{entry.layer === "L1" ? "Solana" : "Rollup"}</span>
      {entry.ms !== undefined ? <span className="tnum text-[var(--t-text-2)]">{entry.ms} ms</span> : null}
      {entry.error ? <span className="text-[var(--t-down)]">{entry.error}</span> : null}
      {entry.signature ? <a className="tnum ml-auto text-[var(--t-text-2)] underline underline-offset-2 hover:text-[var(--t-text)]" href={explorerTx(entry.signature, entry.layer === "Rollup")} target="_blank" rel="noreferrer"
        title={entry.layer === "Rollup" ? "Solana Explorer will ask to read from MagicBlock's public devnet rollup RPC (devnet-as.magicblock.app). Choose Connect." : undefined}>{shortAddress(entry.signature)}</a> : null}
    </li>
  );
}
