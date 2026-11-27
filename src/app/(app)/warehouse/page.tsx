import type { Metadata } from "next";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { redirect } from "next/navigation";
import { can } from "@/server/auth/context";
import { stockOverview } from "@/server/services/ops/stock";
import { stockItemOptions, warehouseOptions } from "@/server/options";
import { WarehouseNav } from "./nav";
import { StockView } from "./stock-view";

export const metadata: Metadata = { title: "Склад" };

export default async function WarehousePage() {
  const ctx = await requireServerCtx();
  if (!can(ctx, "warehouse.view") && !can(ctx, "purchasing.view")) {
    if (can(ctx, "warehouse.writeoff")) redirect("/warehouse/write-offs");
    redirect("/forbidden?need=warehouse.view");
  }
  const [data, warehouses, items] = await Promise.all([stockOverview(ctx), warehouseOptions(ctx), stockItemOptions()]);
  return (
    <>
      <WarehouseNav edit={can(ctx, "warehouse.edit")} />
      <StockView data={data as never} warehouses={warehouses} items={items} canEdit={can(ctx, "warehouse.edit")} canPurchase={can(ctx, "purchasing.edit")} />
    </>
  );
}
