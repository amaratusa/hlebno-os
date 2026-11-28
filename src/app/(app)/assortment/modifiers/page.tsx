import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listModifierGroups } from "@/server/services/modifiers";
import { productOptions, stockItemOptions } from "@/server/options";
import { AssortmentNav } from "../nav";
import { ModifiersView, type GroupRow } from "./modifiers-view";

export const metadata: Metadata = { title: "Модификаторы товаров" };

export default async function ModifiersPage() {
  const ctx = await requirePagePerm("assortment.view");
  const [groups, products, items] = await Promise.all([listModifierGroups(ctx), productOptions(), stockItemOptions()]);
  return (
    <>
      <AssortmentNav />
      <ModifiersView
        groups={groups as unknown as GroupRow[]}
        products={products.map((p) => ({ id: p.value, name: p.label }))}
        items={items.map((i) => ({ id: i.value, name: i.label.replace(/ \([^)]*\)$/, ""), unit: i.unit }))}
        canEdit={can(ctx, "assortment.edit")}
      />
    </>
  );
}
