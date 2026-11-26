import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { campaignDef, marketingStats, promoCodeDef } from "@/server/services/ops/commerce";
import { MarketingNav } from "../nav";
import { PromoView } from "./promo-view";

export const metadata: Metadata = { title: "Промокоды" };

export default async function PromoPage() {
  const ctx = await requirePagePerm("marketing.view");
  const [rows, campaigns, stats] = await Promise.all([listResource(ctx, promoCodeDef), listResource(ctx, campaignDef), marketingStats(ctx)]);
  return (
    <>
      <MarketingNav />
      <PromoView
        rows={(rows as Record<string, unknown>[]).map((r) => ({ ...r, stats: stats.byCode[r.id as string] ?? null })) as never}
        campaigns={(campaigns as { id: string; name: string }[]).map((c) => ({ value: c.id, label: c.name }))}
        canEdit={can(ctx, "marketing.edit")}
      />
    </>
  );
}
