"use client";

// Marketing landing (Onyx design): sky-gradient hero, glass credibility pill,
// one glass CTA, and the dark app panel that floats up over the fold. Every
// number that claims to be live is read from the v2 exchange in the MagicBlock
// rollup or from the Equinox Index service; anything illustrative is tagged in
// the panel. Nothing here reads the retired v1 exchange or its market maker.

import Link from "next/link";
import { useMemo } from "react";
import * as v2 from "@/clients/equinox-v2/src";
import { ThemeToggle } from "@/components/theme-toggle";
import { MarketIcon } from "@/components/ui/market-icon";
import { DOCS_URL } from "@/components/layout/top-bar";
import { marketPair } from "@/lib/v3-markets";
import { BrandMark } from "@/components/ui/brand-mark";
import { Reveal } from "@/components/reveal";
import { V2_CONFIG } from "@/features/v2/config";
import { ASK, BID, bookSide, candlesFromPoints, initialMarginBps, marketStatus, MAX_PRICE_AGE_SECONDS, priceUsd, sharesOf, windowStats, type Level } from "@/features/v2/model";
import { useIndexHistory, useRollup } from "@/features/v2/use-v2";
import type { MarketFacts, PerpDemoData } from "./app-preview";
import { LandingHero } from "./landing-hero";
import styles from "./landing.module.css";

const REPO_URL = "https://github.com/Ansh-699/Equinox";
const COINGECKO_URL = "https://www.coingecko.com/en/api";
/** The market the terminal opens on. */
const DEMO = V2_CONFIG.markets.find((m) => m.index === 1) ?? V2_CONFIG.markets[0];
const CANDLE_SECONDS = 900;
/** Nobody trades from this page: it reads the rollup every 3 s, not every second as the terminal does. */
const READ_MS = 3_000;

const FEATURES = [
  { title: "Matched in a MagicBlock rollup", body: "The order book lives in a MagicBlock Ephemeral Rollup, so an order does not wait for a Solana block. The terminal shows how long each transaction took." },
  { title: "One index price per company", body: `Each market trades on the Equinox Index: one price built from every issuer's token for that company, posted to the rollup by a keeper. A price older than ${MAX_PRICE_AGE_SECONDS} seconds closes its market to new positions.` },
  { title: "Collateral stays on Solana", body: "Test USDC sits in the program vault on Solana devnet. The rollup holds the book and the positions, and a withdrawal is paid on Solana after a checkpoint." },
] as const;

export function LandingView() {
  const rollup = useRollup(DEMO.index, null, READ_MS);
  const history = useIndexHistory(DEMO.symbol);
  // A failed read says nothing about the markets now, so nothing is shown for them.
  const data = rollup.error ? null : rollup.data;

  const markets = useMemo<MarketFacts[]>(() => V2_CONFIG.markets.map((m) => {
    const slot = data?.slots.get(m.index);
    // Mode and price age as of the read, both from the one price board account.
    const status = data && slot ? marketStatus(slot.mode, 0, slot, Math.floor(data.fetchedAt / 1000)) : null;
    return { symbol: m.symbol, name: m.name, price: slot && slot.price > 0n ? priceUsd(slot.price, m.scale) : null, status: status?.label ?? null, open: status?.state === "open" };
  }), [data]);

  const demo = useMemo<PerpDemoData>(() => {
    const slot = data?.slots.get(DEMO.index);
    const epoch = data?.market?.bookEpoch ?? 0;
    const level = (l: Level) => ({ price: priceUsd(l.price, DEMO.scale), size: sharesOf(l.quantity, DEMO.scale) });
    return {
      symbol: DEMO.symbol, name: DEMO.name,
      price: markets.find((m) => m.symbol === DEMO.symbol)?.price ?? null,
      candles: candlesFromPoints(history.points, CANDLE_SECONDS),
      stats: windowStats(history.points),
      initialMarginBps: slot ? Number(initialMarginBps(slot)) : 2_000,
      bids: bookSide(data?.pages ?? [], BID, epoch).map(level),
      asks: bookSide(data?.pages ?? [], ASK, epoch).map(level),
      // The maker's side is on the fill; the taker took the other one.
      fills: (data?.fills ?? []).map((f) => ({ id: String(f.index), price: priceUsd(f.price, DEMO.scale), size: sharesOf(f.quantity, DEMO.scale), buy: f.makerSide === ASK })),
      read: data !== null,
      markets,
    };
  }, [data, history.points, markets]);

  return (
    <div className={styles.bleed}>
      <div className={styles.announce}>
        Now live on Solana devnet ·{" "}
        <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">Docs</a> ·{" "}
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        <span style={{ position: "absolute", right: 12, top: 2 }}><ThemeToggle className="!h-6 !w-6 !text-[#123c66] hover:!bg-white/40" /></span>
      </div>

      <div className={styles.skyZone}>
        <LandingHero demo={demo} />
      </div>

      <div className={styles.lower}>
        <Reveal>
          <section className={styles.featureRow}>
            {FEATURES.map((f) => (
              <div key={f.title} className={styles.featureCard}>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </div>
            ))}
          </section>
        </Reveal>

        <Reveal>
          <section className={styles.marketsStrip}>
            <h2 className={styles.stripTitle}>Live on devnet right now</h2>
            <div className={styles.stripGridFour}>
              {markets.map((m) => (
                <Link key={m.symbol} href="/v2" className={styles.previewCard}>
                  <span className={styles.marketHead}><MarketIcon symbol={m.symbol} size={26} /><span className={styles.previewTitle}>{marketPair(m.symbol)}</span></span>
                  <span className={styles.previewPrices}>
                    <span className={styles.pYes}>{m.price === null ? "—" : `$${m.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</span>
                  </span>
                  <span className={styles.previewVol}>Equinox Index · {m.status ?? "reading the rollup…"}</span>
                </Link>
              ))}
            </div>
            <div className={styles.stripStats}>
              <span><strong>{data ? markets.filter((m) => m.open).length : "—"}</strong> of {markets.length} markets open</span>
              <span><strong>{MAX_PRICE_AGE_SECONDS}s</strong> price freshness rule</span>
              <span>liquidity: <strong>operator test bot</strong></span>
              <span>test tokens only</span>
              <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">Powered by CoinGecko</a>
            </div>
          </section>
        </Reveal>
      </div>

      <footer className={styles.mega}>
        <div className={styles.megaInner}>
          <div className={styles.megaBrand}>
            <BrandMark size={30} darkSurface />
            EQUINOX
          </div>
          <div className={styles.megaCols}>
            <div>
              <span className={styles.megaColTitle}>Socials</span>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
              <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">Docs</a>
            </div>
            <div>
              <span className={styles.megaColTitle}>Quick links</span>
              <Link href="/v2">Trade</Link>
              <Link href="/launch">Launch</Link>
              <a href={`${V2_CONFIG.indexUrl}/index`} target="_blank" rel="noopener noreferrer">Equinox Index</a>
            </div>
            <div>
              <span className={styles.megaColTitle}>Protocol</span>
              <a href={`https://explorer.solana.com/address/${v2.PROGRAM_ID}?cluster=devnet`} target="_blank" rel="noopener noreferrer">Program on Explorer</a>
              <a href={`${REPO_URL}/tree/main/docs/v2`} target="_blank" rel="noopener noreferrer">How v2 works</a>
            </div>
            <div>
              <span className={styles.megaColTitle}>Resources</span>
              <a href="https://www.magicblock.gg" target="_blank" rel="noopener noreferrer">MagicBlock</a>
              <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">CoinGecko API</a>
              <a href="https://solana.com" target="_blank" rel="noopener noreferrer">Solana</a>
              <a href="https://prestocks.com" target="_blank" rel="noopener noreferrer">PreStocks</a>
              <a href="https://www.meteora.ag" target="_blank" rel="noopener noreferrer">Meteora</a>
            </div>
          </div>
          <div className={styles.megaRule} />
          <p className={styles.megaCopy}>
            © 2026 Equinox. Solana devnet.
          </p>
        </div>
        <div className={styles.megaMark} aria-hidden>
          <span className={styles.megaMarkText}>EQUINOX</span>
        </div>
      </footer>
    </div>
  );
}
