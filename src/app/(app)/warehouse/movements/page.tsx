import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listMovements } from "@/server/services/ops/stock";
import { dayConsumption } from "@/server/services/sale-consumption";
import { todayMsk } from "@/lib/dates";
import { stockItemOptions, warehouseOptions } from "@/server/options";
import { WarehouseNav } from "../nav";
import { MovementsView } from "./movements-view";

export const metadata: Metadata = { title: "Движения по складу" };

export default async function MovementsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const ctx = await requirePagePerm("warehouse.view");
  const sp = await searchParams;
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayMsk();
  const [rows, warehouses, items, consumption] = await Promise.all([listMovements(ctx, new URLSearchParams({ limit: "2000" })), warehouseOptions(ctx), stockItemOptions(), dayConsumption(ctx, { date })]);
  return (
    <>
      <WarehouseNav edit={can(ctx, "warehouse.edit")} />
      <MovementsView rows={rows as never} warehouses={warehouses} items={items} consumption={consumption as never} canEdit={can(ctx, "warehouse.edit")} />
    </>
  );
}
