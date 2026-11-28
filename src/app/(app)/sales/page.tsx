import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { currentOutletId } from "@/server/auth/outlet";
import { salesAnalytics } from "@/server/services/ops/sales";
import { modifierSales } from "@/server/services/modifiers";
import { SalesNav } from "./nav";
import { salesPeriod } from "./period";
import { AnalyticsView } from "./analytics-view";

export const metadata: Metadata = { title: "Продажи" };

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePagePerm("sales.view");
  const p = salesPeriod(await searchParams);
  const outletId = (await currentOutletId()) ?? undefined;
  const [data, modifiers] = await Promise.all([salesAnalytics(ctx, { ...p, outletId }), modifierSales(ctx, { ...p, outletId })]);
  return (
    <>
      <SalesNav />
      <AnalyticsView data={data as never} modifiers={modifiers} period={p} outletScoped={!!outletId} />
    </>
  );
}
