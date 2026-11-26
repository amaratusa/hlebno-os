import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getRecipe } from "@/server/services/ops/recipes";
import { orNotFound } from "@/server/page-utils";
import { productOptions, stockItemOptions } from "@/server/options";
import { RecipeView } from "./recipe-view";

export const metadata: Metadata = { title: "Техкарта" };

export default async function RecipePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("recipes.view");
  const { id } = await params;
  const data = await orNotFound(getRecipe(ctx, id));
  const [products, items] = data.canEdit ? await Promise.all([productOptions(), stockItemOptions(["RAW", "PACKAGING", "OTHER"])]) : [[], []];
  return <RecipeView data={data as never} products={products} items={items.map((i) => ({ ...i, name: i.label.replace(/ \([^)]*\)$/, "") }))} />;
}
