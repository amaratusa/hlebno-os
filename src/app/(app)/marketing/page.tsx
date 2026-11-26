import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { campaignDef, marketingStats } from "@/server/services/ops/commerce";
import { MarketingNav } from "./nav";
import { CampaignsView } from "./campaigns-view";

export const metadata: Metadata = { title: "Маркетинг" };

export default async function MarketingPage() {
  const ctx = await requirePagePerm("marketing.view");
  const [rows, stats] = await Promise.all([listResource(ctx, campaignDef), marketingStats(ctx)]);
  return (
    <>
      <MarketingNav />
      <CampaignsView rows={(rows as never[]).map((r: Record<string, unknown>) => ({ ...r, stats: stats.byCampaign[r.id as string] ?? null })) as never} canEdit={can(ctx, "marketing.edit")} />
    </>
  );
}
