import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { currentOutletId } from "@/server/auth/outlet";
import { listSales } from "@/server/services/ops/sales";
import { outletOptions, productOptions } from "@/server/options";
import { SalesNav } from "../nav";
import { salesPeriod } from "../period";
import { ReceiptsView } from "./receipts-view";

export const metadata: Metadata = { title: "Чеки" };

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePagePerm("sales.view");
  const p = salesPeriod(await searchParams);
  const outletId = (await currentOutletId()) ?? undefined;
  const [rows, outlets, products] = await Promise.all([listSales(ctx, { ...p, outletId }), outletOptions(ctx), productOptions()]);
  return (
    <>
      <SalesNav />
      <ReceiptsView rows={rows as never} period={p} outlets={outlets} products={products} canEdit={can(ctx, "sales.edit")} />
    </>
  );
}
