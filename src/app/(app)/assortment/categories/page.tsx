import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { productCategoryDef } from "@/server/services/ops/catalog";
import { AssortmentNav } from "../nav";
import { CategoriesView } from "./categories-view";

export const metadata: Metadata = { title: "Категории товаров" };

export default async function CategoriesPage() {
  const ctx = await requirePagePerm("assortment.view");
  const rows = await listResource(ctx, productCategoryDef);
  return (
    <>
      <AssortmentNav />
      <CategoriesView rows={rows as never} canEdit={can(ctx, "assortment.edit")} />
    </>
  );
}
