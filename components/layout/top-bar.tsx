"use client";
/* eslint-disable @next/next/no-img-element -- wallet icons are extension data URIs */

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, Compass, Menu, Settings, WalletCards, X, Zap } from "lucide-react";
import { WalletDrawer } from "@/components/wallet/wallet-drawer";
import type { AppAuth } from "@/components/app-providers";
import { ThemeToggle } from "@/components/theme-toggle";
import { BrandMark } from "@/components/ui/brand-mark";
import { PROGRAM_ID as V2_PROGRAM_ID } from "@/clients/equinox-v2/src/constants";
import { DOCS_URL } from "@/features/v2/config";
import { DEMO_PROGRAM_ID } from "@/lib/demo-config";
import { useAccountSummary } from "@/features/portfolio/use-account-summary";
import { formatUsdUnits, Skeleton } from "@/components/ui/primitives";

const LOW_SOL_LAMPORTS = 10_000_000n;

const OPEN_WALLET_EVENT = "equinox:open-wallet";
/** Opens the wallet drawer from anywhere (e.g. "Sign in to trade"). */
export function openWalletDrawer() {
  window.dispatchEvent(new Event(OPEN_WALLET_EVENT));
}

export type ActiveSection = "trade" | "v2" | "launch" | "pre-ipo" | "portfolio" | "activity" | "settings" | "diagnostics";

type AuthDisplayBranch = "signed_in" | "choose_wallet" | "signed_out";

function branchFor(auth: AppAuth): AuthDisplayBranch {
  if (auth.walletAddress) return "signed_in";
  if (auth.wallets.length > 0) return "choose_wallet";
  return "signed_out";
}

const NAV = [
  // The v2 exchange: one vault, cross margin, rollup-only book (features/v2). v1's terminal and
  // its launchpad are retired on devnet: they stay at /trade and /launch for anyone who has the
  // address, and this navigation does not list them.
  { id: "v2", href: "/v2", label: "Trade" },
  { id: "pre-ipo", href: "/pre-ipo", label: "Pre-IPO" },
] as const satisfies readonly { id: ActiveSection; href: string; label: string }[];
/** Pages of the v1 exchange, its launchpad and its accounts. They stay reachable and say that v1 is retired. */
const V1_SECTIONS: readonly ActiveSection[] = ["trade", "launch", "pre-ipo", "portfolio", "activity", "settings", "diagnostics"];

/** Account pages live behind the wallet pill (drawer tabs) rather than the
 * main nav; the mobile menu lists them too. */
const ACCOUNT_NAV = [
  { id: "portfolio", href: "/portfolio", label: "Portfolio" },
  { id: "activity", href: "/activity", label: "Activity" },
  { id: "settings", href: "/settings", label: "Settings" },
] as const satisfies readonly { id: ActiveSection; href: string; label: string }[];
const ACCOUNT_SECTIONS: readonly ActiveSection[] = ["portfolio", "activity", "settings", "diagnostics"];

const ICON_LINK = "hidden h-8 w-8 items-center justify-center rounded text-[var(--t-text-2)] transition-colors hover:bg-[var(--t-surface-3)] hover:text-[var(--t-text)] sm:inline-flex";

/** Terminal top bar (SlipStream TerminalNav): identity and sections on the
 * left; utilities, theme and wallet on the right. `onTradeClick` was for the nav's link to the
 * v1 terminal, which is gone; v1 still passes it. */
export function TopBar({ active, auth, network = "Devnet" }: { active: ActiveSection; auth: AppAuth; onTradeClick?: () => void; network?: "Devnet" | "Mainnet" }) {
  // Sign in / Choose wallet / address+Log out are mutually exclusive: activating
  // one unmounts it. Move focus to whichever replaces it so keyboard users are
  // never stranded on <body> (tests/browser/keyboard-only.spec.ts).
  const primaryActionRef = useRef<HTMLElement | null>(null);
  const setPrimaryActionRef = (el: HTMLElement | null) => { primaryActionRef.current = el; };
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const summary = useAccountSummary(auth.walletAddress);
  const accountActive = ACCOUNT_SECTIONS.includes(active);
  // The pill's dollar figure and the drawer are the v1 account (v1 test USDC and seats). On /v2 the
  // terminal shows the v2 account itself, so the pill there carries only SOL and the address.
  const v1Account = active !== "v2";
  const closeDrawer = useCallback(() => { setDrawer(false); primaryActionRef.current?.focus(); }, []);
  useEffect(() => {
    const open = () => setDrawer(true);
    window.addEventListener(OPEN_WALLET_EVENT, open);
    return () => window.removeEventListener(OPEN_WALLET_EVENT, open);
  }, []);
  const walletIcon = auth.walletOptions.find((option) => option.name.toLowerCase() === auth.walletClientType)?.icon;
  const branch = branchFor(auth);
  const previousBranchRef = useRef(branch);
  useEffect(() => {
    if (previousBranchRef.current !== branch) primaryActionRef.current?.focus();
    previousBranchRef.current = branch;
  }, [branch]);

  return (
    <>
    <header className="relative flex h-[56px] shrink-0 items-center border-b border-[var(--t-border)] bg-[var(--t-bg)] px-4 sm:px-5">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <Link href="/" className="flex shrink-0 items-center gap-2" aria-label="Equinox home">
        <BrandMark size={28} />
        <span className="text-[20px] font-semibold tracking-[-0.03em] text-[var(--t-text)]">Equinox</span>
      </Link>
      <span className="ml-2.5 hidden rounded-[5px] border border-[var(--t-border)] px-1.5 py-px text-[10.5px] font-medium text-[var(--t-text-3)] xl:inline">{network}</span>

      <nav aria-label="Primary navigation" className="ml-7 hidden h-full min-w-0 items-stretch gap-5 md:flex">
        {NAV.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            aria-current={active === item.id ? "page" : undefined}
            className={`relative flex items-center text-[14px] font-medium transition-colors ${
              active === item.id
                ? "text-[var(--t-text)] after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:rounded-full after:bg-[var(--t-accent)]"
                : "text-[var(--t-text-2)] hover:text-[var(--t-text)]"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" className="mr-1 hidden h-8 items-center gap-1.5 rounded px-2.5 text-[13px] font-medium text-[var(--t-text-2)] transition-colors hover:bg-[var(--t-surface-3)] hover:text-[var(--t-text)] sm:inline-flex">
          <BookOpen className="h-4 w-4" strokeWidth={1.75} />Docs
        </a>
        {/* The program the page in view trades on: v2's on the v2 terminal, v1's on the v1 pages. */}
        <a href={`https://explorer.solana.com/address/${active === "v2" ? V2_PROGRAM_ID : DEMO_PROGRAM_ID}?cluster=devnet`} target="_blank" rel="noopener noreferrer" className={ICON_LINK} aria-label="Program on Solana Explorer" title="Program on Explorer">
          <Compass className="h-4 w-4" strokeWidth={1.75} />
        </a>
        <a href="https://www.magicblock.gg/" target="_blank" rel="noopener noreferrer" className={ICON_LINK} aria-label="MagicBlock" title="MagicBlock">
          <Zap className="h-4 w-4" strokeWidth={1.75} />
        </a>
        <Link href="/settings" className={`${ICON_LINK} ${active === "settings" ? "bg-[var(--t-surface-3)] text-[var(--t-text)]" : ""}`} aria-label="Settings" title="Settings" aria-current={active === "settings" ? "page" : undefined}>
          <Settings className="h-4 w-4" strokeWidth={1.75} />
        </Link>
        <ThemeToggle />
        <div className="ml-2 flex items-center gap-2">
          {auth.walletAddress ? (
            <button
              ref={setPrimaryActionRef}
              className={`wallet-button wallet-chip topbar-wallet account-pill ${accountActive ? "account-pill-active" : ""}`}
              onClick={() => setDrawer(true)}
              aria-label={`Account ${auth.walletAddress.slice(0, 4)}...${auth.walletAddress.slice(-4)}${v1Account ? `, balance ${summary.totalUsdc === null ? "loading" : formatUsdUnits(summary.totalUsdc)}` : ""}`}
            >
              {walletIcon ? <img src={walletIcon} alt="" className="h-[18px] w-[18px] rounded-[5px]" /> : <WalletCards size={15} />}
              <span className="tnum flex items-center gap-1.5 font-semibold">
                {!v1Account ? null : summary.totalUsdc === null ? <Skeleton className="h-[14px] w-14" /> : formatUsdUnits(summary.totalUsdc)}
                {summary.wallet?.sol !== null && summary.wallet?.sol !== undefined ? (
                  <span className="hidden items-center gap-1 text-[11.5px] font-normal text-[var(--t-text-2)] lg:inline-flex">
                    {v1Account ? "· " : ""}{(Number(summary.wallet.sol) / 1e9).toFixed(3)} SOL
                    {summary.wallet.sol < LOW_SOL_LAMPORTS ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--t-warn)]" title="Low SOL for network fees" /> : null}
                  </span>
                ) : null}
              </span>
              <span className="account-pill-divider hidden h-4 w-px bg-[var(--t-border-strong)] sm:block" aria-hidden />
              <span className="hidden font-mono text-[12px] text-[var(--t-text-2)] sm:inline">{auth.walletAddress.slice(0, 4)}...{auth.walletAddress.slice(-4)}</span>
              <ChevronDown size={14} className="opacity-60" />
            </button>
          ) : (
            <button ref={setPrimaryActionRef} className="wallet-button topbar-wallet" onClick={() => setDrawer(true)}>
              <WalletCards size={15} />
              {auth.wallets.length > 1 ? `Choose wallet (${auth.wallets.length})` : auth.wallets.length === 1 ? "Finish sign-in" : "Connect wallet"}
            </button>
          )}
          <button type="button" onClick={() => setMenu((open) => !open)} aria-expanded={menu} aria-controls="mobile-nav" aria-label={menu ? "Close menu" : "Open menu"}
            className="inline-flex h-8 w-8 items-center justify-center rounded text-[var(--t-text-2)] hover:bg-[var(--t-surface-3)] hover:text-[var(--t-text)] md:hidden">
            {menu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {menu ? (
        <nav id="mobile-nav" aria-label="Mobile navigation" className="absolute inset-x-0 top-full z-40 border-b border-[var(--t-border)] bg-[var(--t-bg)] px-4 py-3 shadow-lg md:hidden">
          <ul className="grid grid-cols-2 gap-1">
            {[...NAV, ...ACCOUNT_NAV].map((item) => (
              <li key={item.id}>
                <Link href={item.href} onClick={() => setMenu(false)} aria-current={active === item.id ? "page" : undefined}
                  className={`block rounded-[8px] px-3 py-2.5 text-[14px] font-medium ${active === item.id ? "bg-[var(--t-surface-3)] text-[var(--t-text)]" : "text-[var(--t-text-2)] hover:bg-[var(--t-surface-3)]"}`}>
                  {item.label}
                </Link>
              </li>
            ))}
            <li>
              <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" onClick={() => setMenu(false)} className="block rounded-[8px] px-3 py-2.5 text-[14px] font-medium text-[var(--t-text-2)] hover:bg-[var(--t-surface-3)]">Docs ↗</a>
            </li>
          </ul>
        </nav>
      ) : null}
    <WalletDrawer auth={auth} open={drawer} onClose={closeDrawer} summary={summary} />
    </header>
    {V1_SECTIONS.includes(active) ? (
      <p data-testid="v1-retired" className="shrink-0 border-b border-[var(--t-warn)]/40 bg-[var(--t-warn)]/10 px-4 py-1.5 text-[12px] leading-snug text-[var(--t-warn)] sm:px-5">
        {network === "Mainnet"
          ? "This is the mainnet page of the v1 launchpad, built before December 2026. It is not part of the Equinox Index entry, and anything signed here spends real SOL and USDC."
          : "Equinox v1 is retired on devnet. This page is kept for reference and may show no quotes, stale prices or an empty book."}{" "}
        <Link href="/v2" className="font-medium underline underline-offset-2">{network === "Mainnet" ? "Trade on v2, on devnet" : "Trade on v2"}</Link>
      </p>
    ) : null}
    </>
  );
}
