import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listRecipes } from "@/server/services/ops/recipes";
import { RecipesList } from "./recipes-list";

export const metadata: Metadata = { title: "Техкарты" };

export default async function RecipesPage() {
  const ctx = await requirePagePerm("recipes.view");
  return <RecipesList rows={(await listRecipes(ctx)) as never} canEdit={can(ctx, "recipes.edit")} />;
}
