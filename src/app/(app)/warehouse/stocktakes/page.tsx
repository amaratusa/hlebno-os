import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listStocktakes } from "@/server/services/ops/stock";
import { warehouseOptions } from "@/server/options";
import { WarehouseNav } from "../nav";
import { StocktakesView } from "./stocktakes-view";

export const metadata: Metadata = { title: "Инвентаризация" };

export default async function StocktakesPage() {
  const ctx = await requirePagePerm("warehouse.view");
  const [rows, warehouses] = await Promise.all([listStocktakes(ctx), warehouseOptions(ctx)]);
  return (
    <>
      <WarehouseNav edit={can(ctx, "warehouse.edit")} />
      <StocktakesView rows={rows as never} warehouses={warehouses} canEdit={can(ctx, "warehouse.edit")} />
    </>
  );
}
