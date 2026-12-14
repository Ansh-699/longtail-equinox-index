import type { Metadata } from "next";
import { PreIpoView } from "@/features/pre-ipo/pre-ipo-view";

export const metadata: Metadata = { title: "Pre-IPO (v1, retired) · Equinox", description: "The Equinox v1 pre-IPO page, retired on devnet and kept for reference. The pre-IPO markets trade on /v2." };

export default function PreIpoPage() {
  return <PreIpoView />;
}

// No request-time data: render once, serve the HTML from cache.
export const dynamic = "force-static";
