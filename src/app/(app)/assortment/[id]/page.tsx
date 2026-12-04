import { PUBLIC_PRODUCT_COVER } from "@/lib/catalog/product-cover";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getProductCard } from "@/server/services/ops/catalog";
import { attachmentsOf } from "@/server/services/attachments";
import { outletOptions, productCategoryOptions, supplierOptions } from "@/server/options";
import { ProductCard } from "./product-card";

export const metadata: Metadata = { title: "Товар" };

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("assortment.view");
  const { id } = await params;
  const data = await getProductCard(ctx, id);
  if (!data) notFound();
  const [attachments, covers, categories, suppliers, outlets] = await Promise.all([attachmentsOf("product", id), attachmentsOf(PUBLIC_PRODUCT_COVER, id), productCategoryOptions(), supplierOptions(), outletOptions(ctx)]);
  return (
    <ProductCard
      data={data as never}
      attachments={attachments}
      covers={covers}
      options={{ categories, suppliers, outlets }}
      canEdit={can(ctx, "assortment.edit")}
      canRecipes={can(ctx, "recipes.edit")}
      canWarehouse={can(ctx, "warehouse.view")}
    />
  );
}
