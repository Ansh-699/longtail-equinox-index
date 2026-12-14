import type { Metadata } from "next";
import { PortfolioView } from "@/features/portfolio/portfolio-view";

export const metadata: Metadata = { title: "Portfolio (v1, retired) · Equinox", description: "Your Equinox v1 test balances, seats and positions. v1 is retired on devnet; your v2 account is on /v2." };

export default function PortfolioPage() {
  return <PortfolioView />;
}

// No request-time data: render once, serve the HTML from cache.
export const dynamic = "force-static";
