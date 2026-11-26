import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listProducts } from "@/server/services/ops/catalog";
import { outletOptions, productCategoryOptions, supplierOptions } from "@/server/options";
import { AssortmentNav } from "./nav";
import { ProductsView } from "./products-view";

export const metadata: Metadata = { title: "Ассортимент" };

export default async function AssortmentPage() {
  const ctx = await requirePagePerm("assortment.view");
  const [rows, categories, suppliers, outlets] = await Promise.all([listProducts(ctx), productCategoryOptions(), supplierOptions(), outletOptions(ctx)]);
  return (
    <>
      <AssortmentNav />
      <ProductsView rows={rows as never} options={{ categories, suppliers, outlets }} canEdit={can(ctx, "assortment.edit")} canExport={can(ctx, "assortment.view")} />
    </>
  );
}
