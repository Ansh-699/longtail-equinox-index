import type { Metadata } from "next";
import { ActivityView } from "@/features/activity/activity-view";

export const metadata: Metadata = { title: "Activity (v1, retired) · Equinox", description: "Fills of the Equinox v1 markets. v1 is retired on devnet; v2 fills are on /v2." };

export default function ActivityPage() {
  return <ActivityView />;
}

// No request-time data: render once, serve the HTML from cache.
export const dynamic = "force-static";
