import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { purchaseRecommendations } from "@/server/services/ops/purchasing";
import { PurchasingNav } from "../nav";
import { RecommendationsView } from "./recommendations-view";

export const metadata: Metadata = { title: "Рекомендации к закупке" };

export default async function RecommendationsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const ctx = await requirePagePerm("purchasing.view");
  const days = Math.min(Math.max(Number((await searchParams).days) || 7, 1), 60);
  const rows = await purchaseRecommendations(ctx, days);
  return (
    <>
      <PurchasingNav />
      <RecommendationsView rows={rows as never} days={days} canEdit={can(ctx, "purchasing.edit")} />
    </>
  );
}
