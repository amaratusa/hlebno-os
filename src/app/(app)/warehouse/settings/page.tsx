import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listResource } from "@/server/services/resource";
import { warehouseDef } from "@/server/services/ops/stock";
import { legalEntityOptions, outletOptions } from "@/server/options";
import { WarehouseNav } from "../nav";
import { WarehousesView } from "./warehouses-view";

export const metadata: Metadata = { title: "Склады" };

export default async function WarehousesPage() {
  const ctx = await requirePagePerm("warehouse.edit");
  const [rows, entities, outlets] = await Promise.all([listResource(ctx, warehouseDef), legalEntityOptions(ctx), outletOptions(ctx)]);
  return (
    <>
      <WarehouseNav edit />
      <WarehousesView rows={rows as never} entities={entities} outlets={outlets} />
    </>
  );
}
