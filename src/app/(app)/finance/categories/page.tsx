import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listFinanceCategories } from "@/server/services/finance";
import { CategoriesView } from "./categories-view";

export const metadata: Metadata = { title: "Статьи доходов и расходов" };

export default async function CategoriesPage() {
  const ctx = await requirePagePerm("finance.view");
  return <CategoriesView categories={await listFinanceCategories(ctx)} canEdit={can(ctx, "settings.manage") || can(ctx, "finance.edit")} />;
}
