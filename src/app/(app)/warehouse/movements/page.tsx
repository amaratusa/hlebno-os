import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listMovements } from "@/server/services/ops/stock";
import { stockItemOptions, warehouseOptions } from "@/server/options";
import { WarehouseNav } from "../nav";
import { MovementsView } from "./movements-view";

export const metadata: Metadata = { title: "Движения по складу" };

export default async function MovementsPage() {
  const ctx = await requirePagePerm("warehouse.view");
  const [rows, warehouses, items] = await Promise.all([listMovements(ctx, new URLSearchParams({ limit: "2000" })), warehouseOptions(ctx), stockItemOptions()]);
  return (
    <>
      <WarehouseNav edit={can(ctx, "warehouse.edit")} />
      <MovementsView rows={rows as never} warehouses={warehouses} items={items} canEdit={can(ctx, "warehouse.edit")} />
    </>
  );
}
