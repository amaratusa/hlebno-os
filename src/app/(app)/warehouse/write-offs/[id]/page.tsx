import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getWriteOffAct } from "@/server/services/ops/writeoffs";
import { stockItemOptions, warehouseOptions } from "@/server/options";
import { orNotFound } from "@/server/page-utils";
import { WriteOffActView } from "./act-view";

export const metadata: Metadata = { title: "Акт списания" };

export default async function WriteOffActPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePageAny("warehouse.view", "warehouse.writeoff", "warehouse.edit");
  const { id } = await params;
  const act = await orNotFound(getWriteOffAct(ctx, id));
  const [warehouses, items] = await Promise.all([warehouseOptions(ctx), stockItemOptions()]);
  return (
    <WriteOffActView
      act={act as never}
      warehouses={warehouses}
      items={items.map((i) => ({ ...i, priceKop: i.costKop }))}
      canEdit={Boolean(act.canEdit)}
      canPost={Boolean(act.canPost)}
      canCreate={can(ctx, "warehouse.writeoff") || can(ctx, "warehouse.edit")}
    />
  );
}
