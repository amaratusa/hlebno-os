import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { stockItemDef } from "@/server/services/ops/stock";
import { productOptions, recipeFamilyOptions, supplierOptions } from "@/server/options";
import { WarehouseNav } from "../nav";
import { ItemsView } from "./items-view";

export const metadata: Metadata = { title: "Номенклатура" };

export default async function ItemsPage() {
  const ctx = await requirePagePerm("warehouse.view");
  const [rows, suppliers, products, recipes] = await Promise.all([listResource(ctx, stockItemDef), supplierOptions(), productOptions(), recipeFamilyOptions()]);
  return (
    <>
      <WarehouseNav edit={can(ctx, "warehouse.edit")} />
      <ItemsView rows={rows as never} suppliers={suppliers} products={products} recipes={recipes} canEdit={can(ctx, "warehouse.edit")} />
    </>
  );
}
