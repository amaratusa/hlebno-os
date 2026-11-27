import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listWriteOffActs } from "@/server/services/ops/writeoffs";
import { stockItemOptions, warehouseOptions } from "@/server/options";
import { WarehouseNav } from "../nav";
import { WriteOffsView } from "./write-offs-view";

export const metadata: Metadata = { title: "Акты списания" };

export default async function WriteOffsPage() {
  const ctx = await requirePageAny("warehouse.view", "warehouse.writeoff", "warehouse.edit");
  const writeoffOnly = !can(ctx, "warehouse.view") && !can(ctx, "warehouse.edit");
  const [rows, warehouses, items] = await Promise.all([
    listWriteOffActs(ctx, new URLSearchParams()),
    warehouseOptions(ctx),
    stockItemOptions(),
  ]);
  return (
    <>
      <WarehouseNav edit={can(ctx, "warehouse.edit")} writeoffOnly={writeoffOnly} />
      <WriteOffsView
        rows={rows as never}
        warehouses={warehouses}
        items={items.map((i) => ({ ...i, priceKop: i.costKop }))}
        canCreate={can(ctx, "warehouse.writeoff") || can(ctx, "warehouse.edit")}
        canApprove={can(ctx, "warehouse.writeoff.approve")}
      />
    </>
  );
}
