import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getIntelligenceOverview } from "@/server/ops/intelligence";
import { networkAnalytics } from "@/server/services/ops/analytics";
import { aiHistory, aiStatus, daySummary } from "@/server/services/ops/ai";
import { serialize } from "@/server/services/common";
import { IntelligenceView } from "./intelligence-view";

export const metadata: Metadata = { title: "ладно. Intelligence" };
export const dynamic = "force-dynamic";

export default async function IntelligencePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAny("analytics.view", "production.view", "ai.use");
  const hasAnalytics = can(ctx, "analytics.view");
  const hasAi = can(ctx, "ai.use");

  const [sp, initial, analyticsData, aiData] = await Promise.all([
    searchParams,
    getIntelligenceOverview(ctx),
    hasAnalytics ? networkAnalytics(ctx) : Promise.resolve(null),
    hasAi
      ? Promise.all([aiStatus(ctx), aiHistory(ctx), daySummary(ctx)]).then(([status, history, summary]) => ({
          status: serialize(status),
          history: serialize(history),
          summary: serialize(summary),
          canManage: ctx.user.role === "OWNER" || ctx.user.role === "CEO",
        }))
      : Promise.resolve(null),
  ]);

  const rawTab = typeof sp.tab === "string" ? sp.tab : undefined;
  const rawSection = typeof sp.section === "string" ? sp.section : undefined;

  return (
    <IntelligenceView
      initial={initial}
      analyticsData={analyticsData as never}
      aiData={aiData as never}
      initialTab={rawTab}
      analyticsSection={rawSection === "reviews" ? "reviews" : "overview"}
      perms={{
        production: can(ctx, "production.view"),
        sales: can(ctx, "sales.view"),
        purchasing: can(ctx, "purchasing.view"),
        analytics: hasAnalytics,
        ai: hasAi,
      }}
    />
  );
}
