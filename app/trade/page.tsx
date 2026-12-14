import type { Metadata } from "next";
import { TradingTerminal } from "@/features/trading/trading-terminal";

export const metadata: Metadata = { title: "Trade (v1, retired) · Equinox", description: "The Equinox v1 terminal, retired on devnet and kept for reference. Trade on /v2." };

// v1 is retired on devnet. The page stays reachable; its top bar says so and links to /v2
// (components/layout/top-bar.tsx), and nothing in the navigation or on the home page links here.
export default function TradePage() {
  return <TradingTerminal />;
}

// No request-time data: render once, serve the HTML from cache.
export const dynamic = "force-static";
