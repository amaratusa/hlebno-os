import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getIntelligenceOverview } from "@/server/ops/intelligence";
import { IntelligenceView } from "./intelligence-view";

export const metadata: Metadata = { title: "ладно. Intelligence" };
export const dynamic = "force-dynamic";

export default async function IntelligencePage() {
  const ctx = await requirePageAny("analytics.view", "production.view", "ai.use");
  const initial = await getIntelligenceOverview(ctx);
  return (
    <IntelligenceView
      initial={initial}
      perms={{
        production: can(ctx, "production.view"),
        sales: can(ctx, "sales.view"),
        purchasing: can(ctx, "purchasing.view"),
        analytics: can(ctx, "analytics.view"),
        ai: can(ctx, "ai.use"),
      }}
    />
  );
}
