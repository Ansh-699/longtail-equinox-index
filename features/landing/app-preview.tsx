"use client";
/* eslint-disable @next/next/no-img-element -- static logos */

// The landing's floating app window: a small, live copy of the v2 terminal in
// its own design tokens (`terminal dark`). The index price, the order book and
// the fills are read from the v2 exchange in the MagicBlock rollup and the chart
// from the Equinox Index history (landing-view.tsx does the reading); the Launch
// and Portfolio tabs are examples and say so.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/ui/brand-mark";
import { marketBase, marketLogo, marketPair } from "@/lib/v3-markets";
import type { Candle, windowStats } from "@/features/v2/model";
import css from "./preview.module.css";

export interface BookLevel { price: number; size: number }
/** One v2 market as its slot on the rollup's price board says. Null fields: not read yet. */
export interface MarketFacts { symbol: string; name: string; price: number | null; status: string | null; open: boolean }

export interface PerpDemoData {
  symbol: string;
  name: string;
  /** The index price on the price board. */
  price: number | null;
  /** The Equinox Index history (up to a day), as 15-minute candles. */
  candles: Candle[];
  /** High, low and change over that history, and the hours it really covers. */
  stats: ReturnType<typeof windowStats>;
  /** The initial margin rate the program applies to this market now, in bps. */
  initialMarginBps: number;
  bids: BookLevel[];
  asks: BookLevel[];
  /** The market's latest fills, newest first, from its fill ring. */
  fills: { id: string; price: number; size: number; buy: boolean }[];
  /** The rollup has answered. */
  read: boolean;
  /** Every v2 market, for the tabs that show more than this one. */
  markets: MarketFacts[];
}

export const PREVIEW_TABS = [
  { id: "trade", label: "Trade" },
  { id: "pre-ipo", label: "Pre-IPO" },
  { id: "launch", label: "Launch" },
  { id: "portfolio", label: "Portfolio" },
] as const;
export type TabId = (typeof PREVIEW_TABS)[number]["id"];

/** Auto-tour: each tab shows this long, once, while the window is in view. */
const TOUR_MS = 6_000;
const BOOK_LEVELS = 8;
const FEED_ROWS = 6;
const DEMO_AMOUNT = 250;
const DEMO_LEVERAGE = 3;
/** Tesla is the one listed company among the v2 markets. */
const LISTED = "TSLA-PERP";

const USD = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = (n: number | null | undefined) => (n == null ? "—" : `$${USD.format(n)}`);

function MarketLogo({ symbol, size = 22 }: { symbol: string; size?: number }) {
  const src = marketLogo(symbol);
  return src ? <img src={src} alt="" width={size} height={size} className={css.logo} /> : <span className={css.logo} style={{ width: size, height: size }} />;
}

/** The selected tab lives in the hero, shared with the pill tabs above the window. */
export function AppPreview({ demo, tab, setTab, touring, stopTour }: { demo: PerpDemoData; tab: TabId; setTab: (id: TabId) => void; touring: boolean; stopTour: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (!e) return;
      if (e.isIntersecting) setRevealed(true);
      setInView(e.intersectionRatio >= 0.6);
    }, { threshold: [0, 0.2, 0.6] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // One pass through the tabs, then back to Trade; any click or key ends it.
  useEffect(() => {
    if (!touring || !inView || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setTimeout(() => {
      const next = PREVIEW_TABS.findIndex((t) => t.id === tab) + 1;
      if (next >= PREVIEW_TABS.length) { setTab("trade"); stopTour(); } else setTab(PREVIEW_TABS[next].id);
    }, TOUR_MS);
    return () => clearTimeout(timer);
  }, [tab, touring, inView, setTab, stopTour]);

  const choose = (id: TabId) => { stopTour(); setTab(id); };

  const showProgress = touring && inView;
  const status = demo.markets.find((m) => m.symbol === demo.symbol)?.status ?? null;

  return (
    <div ref={panelRef} className={`${css.panel} ${revealed ? css.revealed : ""} terminal dark`}>
      <header className={css.appBar}>
        <span className={css.brand}><BrandMark size={20} darkSurface />Equinox</span>
        <span className={css.badge}>Devnet preview</span>
        <nav className={css.nav} aria-label="App preview sections">
          {PREVIEW_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={tab === t.id ? "true" : undefined}
              aria-controls="preview-screen"
              className={css.navTab}
              onClick={() => choose(t.id)}
            >
              {t.label}
              {tab === t.id && <span key={`${t.id}-${showProgress}`} className={css.navLine} data-tour={showProgress} style={{ animationDuration: `${TOUR_MS}ms` }} aria-hidden />}
            </button>
          ))}
        </nav>
        <span className={css.barRight}>
          <span className={css.speed} title={`${demo.name}: the market's mode and the age of its price, read from the rollup's price board`}>
            <span className={css.dot} aria-hidden />
            <span>{status ?? "reading the rollup…"}</span>
          </span>
          <Link href="/v2" className={css.launch}>Launch App</Link>
        </span>
      </header>

      <div id="preview-screen" role="tabpanel" aria-labelledby={`tab-${tab}`} className={css.screens}>
        <div key={tab} className={css.screen}>
          {tab === "trade" && <TradeScreen demo={demo} active={revealed} />}
          {tab === "pre-ipo" && <PreIpoScreen markets={demo.markets.filter((m) => m.symbol !== LISTED)} />}
          {tab === "launch" && <LaunchScreen />}
          {tab === "portfolio" && <PortfolioScreen price={demo.markets.find((m) => m.symbol === LISTED)?.price ?? null} />}
        </div>
        <Feed demo={demo} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Trade */

function TradeScreen({ demo, active }: { demo: PerpDemoData; active: boolean }) {
  const { bids, asks, stats } = demo;
  const up = (stats?.change ?? 0) >= 0;
  const span = `${stats?.hours ?? 24}h`;

  return (
    <div>
      <div className={css.marketBar}>
        <span className={css.pair}><MarketLogo symbol={demo.symbol} /><span>{marketPair(demo.symbol)}</span><span className={css.perp}>PERP</span></span>
        <span className={`${css.lastPrice} tnum`} data-up={up}>{demo.price === null ? "—" : USD.format(demo.price)}</span>
        {stats && <span className={`${css.change} tnum`} data-up={up}>{up ? "+" : "−"}{Math.abs(stats.changePct).toFixed(2)}%</span>}
        <span className={css.stat}><span>{span} High</span><b className="tnum">{stats ? USD.format(stats.high) : "—"}</b></span>
        <span className={css.stat}><span>{span} Low</span><b className="tnum">{stats ? USD.format(stats.low) : "—"}</b></span>
        <span className={css.stat}><span>Price</span><b>Equinox Index</b></span>
      </div>

      <div className={css.grid}>
        <section className={css.chartCol} aria-label="Price chart">
          <div className={css.head}><span className={css.headTab} data-active="true">Chart</span><span className={css.headTab}>Depth</span><span className={css.headNote}>15m · Equinox Index history</span></div>
          <PriceChart candles={demo.candles} up={up} active={active} />
        </section>

        <section className={css.bookCol} aria-label="Order book">
          <div className={css.head}><span className={css.headTab} data-active="true">Book</span><span className={css.chip}>MagicBlock rollup</span></div>
          <Book bids={bids} asks={asks} read={demo.read} />
        </section>

        <section className={css.ticketCol} aria-label="Order ticket">
          <Ticket demo={demo} />
        </section>
      </div>

    </div>
  );
}

/** The market's latest fills, from its fill ring in the rollup: shown under every tab. */
function Feed({ demo }: { demo: PerpDemoData }) {
  const rows = demo.fills.slice(0, FEED_ROWS);
  return (
    <section className={css.feed} aria-label="Latest fills in the rollup">
      <div className={css.head}>
        <span className={css.dot} aria-hidden />
        <span className={css.feedTitle}>Latest fills · {demo.name}</span>
        <span className={css.headNote}>Quotes: operator test bot. Open interest: operator test wallets.</span>
      </div>
      <div className={css.feedRows}>
        {rows.length === 0 && <span className={css.muted}>{demo.read ? "no fills in this market's ring yet" : "reading the rollup…"}</span>}
        {rows.map((row) => (
          <div key={row.id} className={`${css.txCard} glass-card`}>
            {/* The card's grid is label, detail, badge. A fill carries no time and no latency, so there is no badge. */}
            <span className={css.muted}>Fill</span>
            <span className={css.txWhat}>
              <span className="tnum" data-side={row.buy ? "bid" : "ask"}>{row.buy ? "B" : "S"} {row.size.toFixed(2)}</span>
              <span className={`${css.muted} tnum`}> @ {USD.format(row.price)}</span>
              <span className={css.txMarket}>{marketBase(demo.symbol)}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function PriceChart({ candles, up, active }: { candles: Candle[]; up: boolean; active: boolean }) {
  const W = 560, H = 340, PAD = 14;
  const chart = useMemo(() => {
    if (candles.length < 2) return null;
    const lo = Math.min(...candles.map((c) => c.l)), hi = Math.max(...candles.map((c) => c.h));
    const pad = (hi - lo || 1) * 0.08;
    const x = (i: number) => (i / (candles.length - 1)) * (W - 52);
    const y = (p: number) => PAD + (1 - (p - (lo - pad)) / (hi - lo + pad * 2)) * (H - PAD * 2);
    const line = candles.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(c.c).toFixed(1)}`).join(" ");
    const ticks = [0.15, 0.5, 0.85].map((k) => lo - pad + (hi - lo + pad * 2) * (1 - k));
    return { line, area: `${line} L${x(candles.length - 1).toFixed(1)},${H} L0,${H} Z`, ticks, y, lastY: y(candles.at(-1)!.c) };
  }, [candles]);
  if (!chart) return <div className={css.chartEmpty}>loading the index history…</div>;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={css.chart} data-up={up} aria-hidden>
      <defs>
        <linearGradient id="preview-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {chart.ticks.map((p) => (
        <g key={p}>
          <line x1={0} x2={W - 52} y1={chart.y(p)} y2={chart.y(p)} className={css.gridLine} />
          <text x={W - 4} y={chart.y(p) + 3} textAnchor="end" className={css.axis}>{USD.format(p)}</text>
        </g>
      ))}
      <path d={chart.area} fill="url(#preview-area)" />
      <path d={chart.line} className={`${css.line} ${active ? css.draw : ""}`} pathLength={1} />
      <line x1={0} x2={W - 52} y1={chart.lastY} y2={chart.lastY} className={css.lastLine} />
    </svg>
  );
}

function Book({ bids, asks, read }: { bids: BookLevel[]; asks: BookLevel[]; read: boolean }) {
  const side = (levels: BookLevel[]) => {
    let total = 0;
    return levels.slice(0, BOOK_LEVELS).map((l) => ({ ...l, total: (total += l.size) }));
  };
  const a = side(asks), b = side(bids);
  const max = Math.max(a.at(-1)?.total ?? 0, b.at(-1)?.total ?? 0, 1);
  const spread = bids[0] && asks[0] ? asks[0].price - bids[0].price : null;
  const mid = bids[0] && asks[0] ? (bids[0].price + asks[0].price) / 2 : null;
  const row = (l: { price: number; size: number; total: number }, kind: "bid" | "ask") => (
    <div key={`${kind}-${l.price}`} className={css.level} data-side={kind} style={{ ["--depth" as string]: `${(l.total / max) * 100}%` }}>
      <span className="tnum">{USD.format(l.price)}</span>
      <span className="tnum">{l.size.toFixed(2)}</span>
      <span className="tnum">{l.total.toFixed(2)}</span>
    </div>
  );
  if (!a.length && !b.length) return <div className={css.bookEmpty}>{read ? "no resting orders in this market" : "reading the rollup…"}</div>;
  return (
    <div className={css.book}>
      <div className={css.levelHead}><span>Price</span><span>Size</span><span>Total</span></div>
      <div className={css.asks}>{[...a].reverse().map((l) => row(l, "ask"))}</div>
      <div className={css.mid}><span className="tnum">{mid === null ? "—" : USD.format(mid)}</span><span className={css.muted}>spread <span className="tnum">{spread === null ? "—" : spread.toFixed(2)}</span></span></div>
      <div>{b.map((l) => row(l, "bid"))}</div>
    </div>
  );
}

function Ticket({ demo }: { demo: PerpDemoData }) {
  const price = demo.price;
  // What the program allows now: the margin rate rises with the index confidence.
  const maxLeverage = Math.max(1, Math.floor(10_000 / demo.initialMarginBps));
  const leverage = Math.min(DEMO_LEVERAGE, maxLeverage);
  const [side, setSide] = useState<"long" | "short">("long");
  const [amount, setAmount] = useState(0);
  useEffect(() => {
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1_200;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = duration ? Math.min((t - t0) / duration, 1) : 1;
      setAmount(DEMO_AMOUNT * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const base = marketBase(demo.symbol);
  const size = price ? Math.floor((amount * leverage) / price) : 0;
  const notional = price ? size * price : 0;
  return (
    <>
      <div className={css.head}><span className={css.headTab} data-active="true">Market</span><span className={css.headTab}>Limit</span></div>
      <div className={css.ticket}>
        <div className={css.sides}>
          <button type="button" data-side="long" data-active={side === "long"} onClick={() => setSide("long")}>Buy<small>takes the best ask</small></button>
          <button type="button" data-side="short" data-active={side === "short"} onClick={() => setSide("short")}>Sell<small>hits the best bid</small></button>
        </div>
        <label className={css.fieldLabel}>Amount</label>
        <div className={css.field}><span className="tnum">{USD.format(amount)}</span><span className={css.muted}>USDC</span></div>
        <div className={css.fieldLabel}><span>Size multiplier</span><span className={`${css.accentText} tnum`}>{leverage.toFixed(1)}×</span></div>
        <div className={css.slider} aria-hidden><span style={{ width: `${maxLeverage > 1 ? ((leverage - 1) / (maxLeverage - 1)) * 100 : 100}%` }} /></div>
        <dl className={css.calc}>
          <div><dt>Size</dt><dd className="tnum">{size} {base}</dd></div>
          <div><dt>Notional</dt><dd className="tnum">{usd(notional)}</dd></div>
          <div><dt>Initial margin</dt><dd className="tnum">{usd((notional * demo.initialMarginBps) / 10_000)}</dd></div>
        </dl>
        <Link href="/v2" className={css.place} data-side={side}>Place order · {side === "long" ? "Long" : "Short"} {size} {base}</Link>
        <p className={css.fine}>An example order. On the terminal your wallet signs, or a one-click key you approve once.</p>
      </div>
    </>
  );
}

/* -------------------------------------------------------------- Pre-IPO */

function PreIpoScreen({ markets }: { markets: MarketFacts[] }) {
  return (
    <div className={css.pad}>
      <div className={css.screenHead}>
        <div><h3>Pre-IPO perpetuals</h3><p className={css.muted}>Each trades on the Equinox Index: one price from every issuer&apos;s token for that company.</p></div>
        <a className={css.chip} href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Powered by CoinGecko</a>
      </div>
      <div className={css.cards}>
        {markets.map((m) => (
          <Link key={m.symbol} href="/v2" className={`${css.marketCard} glass-card`}>
            <span className={css.pair}><MarketLogo symbol={m.symbol} size={26} /><span>{marketPair(m.symbol)}</span><span className={css.perp}>PERP</span></span>
            <span className={`${css.cardPrice} tnum`}>{usd(m.price)}</span>
            <span className={css.muted}>{m.status ?? "reading the rollup…"}</span>
            {m.open ? <span className={css.cardActions}><span data-side="long">Long</span><span data-side="short">Short</span></span> : null}
          </Link>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- Launch */

/** Example launches in the Launch page's Pulse layout (devnet only has test tokens). */
interface ExampleLaunch { symbol: string; name: string; theme: string; mc: number; progress: number; age: string; holders: number; txs: number; preset: string; hue: number }
const PULSE: { title: string; hint: string; rows: ExampleLaunch[] }[] = [
  { title: "New pairs", hint: "On the bonding curve", rows: [
    { symbol: "GIGA", name: "Gigafactory", theme: "TSLA", mc: 214, progress: 0.04, age: "2m", holders: 3, txs: 4, preset: "Price discovery", hue: 12 },
    { symbol: "CUDA", name: "Cuda Cores", theme: "NVDA", mc: 318, progress: 0.19, age: "9m", holders: 8, txs: 11, preset: "Earnings window", hue: 95 },
  ] },
  { title: "Final stretch", hint: "≥ 60% to graduation", rows: [
    { symbol: "VISION", name: "Vision Pro", theme: "AAPL", mc: 1_420, progress: 0.72, age: "31m", holders: 24, txs: 58, preset: "Steady pair", hue: 210 },
    { symbol: "OPTIMUS", name: "Optimus Bot", theme: "TSLA", mc: 1_760, progress: 0.88, age: "48m", holders: 37, txs: 91, preset: "Quick graduate", hue: 280 },
  ] },
  { title: "Graduated", hint: "Migrated to Meteora DAMM v2", rows: [
    { symbol: "BLKWL", name: "Blackwell", theme: "NVDA", mc: 2_140, progress: 1, age: "2h", holders: 61, txs: 204, preset: "Earnings window", hue: 150 },
    { symbol: "MAG7", name: "Magnificent Seven", theme: "AAPL", mc: 2_380, progress: 1, age: "5h", holders: 88, txs: 312, preset: "Price discovery", hue: 330 },
  ] },
];
const THRESHOLD_USD = 480;
const compactUsd = (n: number) => (n >= 1_000 ? `$${(n / 1_000).toFixed(2)}K` : `$${n.toFixed(0)}`);

function LaunchScreen() {
  return (
    <div className={css.pad}>
      <div className={css.screenHead}>
        <div><h3>Pulse</h3><p className={css.muted}>Stock-themed tokens on Meteora bonding curves, priced in USDC.</p></div>
        <span className={css.chip}><img src="/landing/meteora.svg" alt="" width={14} height={14} />Meteora DBC</span>
        <Link href="/launch" className={css.smallCta}>Create a launch</Link>
      </div>
      <div className={css.pulse}>
        {PULSE.map((col) => (
          <section key={col.title} className={css.pulseCol} aria-label={col.title}>
            <div className={css.pulseHead}><b>{col.title}</b><span className={`${css.count} tnum`}>{col.rows.length}</span><span className={css.pulseHint}>{col.hint}</span></div>
            {col.rows.map((r) => {
              const graduated = r.progress >= 1;
              return (
                <article key={r.symbol} className={css.launchRow}>
                  <span className={css.avatar} style={{ background: `linear-gradient(135deg, hsl(${r.hue} 70% 55%), hsl(${(r.hue + 60) % 360} 70% 40%))` }}>{r.symbol.slice(0, 2)}</span>
                  <span className={css.launchMain}>
                    <span className={css.launchTop}><b>{r.symbol}</b><span className={css.muted}>{r.name}</span><span className={css.mc}>MC <b className="tnum">{compactUsd(r.mc)}</b></span></span>
                    <span className={`${css.launchMeta} tnum`}><span className={css.age}>{r.age}</span><span>{r.holders} holders</span><span>TX {r.txs}</span><span className={css.theme}>{r.theme}</span></span>
                    <span className={css.curve}>
                      <span className={css.curveBar} data-done={graduated}><span style={{ width: `${Math.round(r.progress * 100)}%` }} /></span>
                      <span className={`${css.muted} tnum`}>{graduated ? "graduated" : `${Math.round(r.progress * 100)}% · ${compactUsd(r.progress * THRESHOLD_USD)}/${compactUsd(THRESHOLD_USD)}`}</span>
                    </span>
                    <span className={css.launchFoot}>
                      <span className={css.preset}>{r.preset}</span>
                      {graduated ? <span className={css.accentText}>DAMM v2</span> : <span className={css.quickBuy}>⚡ $25</span>}
                    </span>
                  </span>
                </article>
              );
            })}
          </section>
        ))}
      </div>
      <p className={css.fine}>Example launches.</p>
    </div>
  );
}

/* ------------------------------------------------------------ Portfolio */

function PortfolioScreen({ price }: { price: number | null }) {
  const mark = price ?? 380;
  const entry = mark * 0.985, size = 2, collateral = 250;
  const pnl = (mark - entry) * size;
  return (
    <div className={css.pad}>
      <div className={css.screenHead}>
        <div><h3>Portfolio</h3><p className={css.muted}>An example account, marked at the TSLA index price on the board.</p></div>
        <span className={css.chip}>Example</span>
      </div>
      <div className={css.summary}>
        {[["Equity", usd(collateral + 750 + pnl)], ["Available", usd(750)], ["Unrealized PnL", `${pnl >= 0 ? "+" : "−"}${usd(Math.abs(pnl))}`]].map(([k, v]) => (
          <div key={k} className="glass-card"><span className={css.muted}>{k}</span><b className="tnum" data-up={k === "Unrealized PnL" ? pnl >= 0 : undefined}>{v}</b></div>
        ))}
      </div>
      <div className={css.sectionLabel}>Positions</div>
      <div className={`${css.position} glass-card`}>
        <div className={css.positionTop}>
          <span className={css.pair}><MarketLogo symbol="TSLA-PERP" /><span>TSLA/USDC</span><span className={css.long}>Long {size}</span><span className={css.muted}>{((size * mark) / collateral).toFixed(1)}×</span></span>
          <span className={`${css.pnl} tnum`} data-up={pnl >= 0}>{pnl >= 0 ? "+" : "−"}{usd(Math.abs(pnl))} ({((pnl / collateral) * 100).toFixed(1)}%)</span>
          <span className={css.positionBtns}><span data-close>Close</span></span>
        </div>
        <div className={css.positionStats}>
          {[["Value", usd(size * mark)], ["Entry", USD.format(entry)], ["Mark", USD.format(mark)], ["Collateral", usd(collateral)]].map(([k, v]) => <span key={k}><span className={css.muted}>{k}</span> <span className="tnum">{v}</span></span>)}
          <span><span className={css.muted}>Health</span> <span className={css.healthy}>healthy</span></span>
        </div>
      </div>
      <div className={css.sectionLabel}>Open orders</div>
      <div className={`${css.order} glass-card`}>
        <span className={css.pair}><MarketLogo symbol="OPENAI-PERP" size={20} /><span>OPENAI/USDC</span></span>
        <span className={css.muted}>Limit · Buy</span>
        <span className="tnum">1 @ {usd(1300)}</span>
        <span className={css.positionBtns}><span>Cancel</span></span>
      </div>
    </div>
  );
}
