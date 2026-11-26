import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listProduction, productionNeeds } from "@/server/services/ops/production";
import { listRecipeOptions } from "@/server/services/ops/recipes";
import { legalEntityOptions, userOptions, warehouseOptions } from "@/server/options";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { ProductionView } from "./production-view";

export const metadata: Metadata = { title: "Производство" };

function monday(d: string) {
  const wd = parseDateOnly(d).getUTCDay();
  return addDays(d, -((wd + 6) % 7));
}

export default async function ProductionPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const ctx = await requirePagePerm("production.view");
  const { week } = await searchParams;
  let from: string;
  try { from = monday(week ?? todayMsk()); } catch { from = monday(todayMsk()); }
  const to = addDays(from, 6);
  const edit = can(ctx, "production.edit");
  const [tasks, needs, recipes, entities, warehouses, users] = await Promise.all([
    listProduction(ctx, { from, to }),
    productionNeeds(ctx, { from, to }),
    listRecipeOptions(ctx),
    legalEntityOptions(ctx),
    warehouseOptions(ctx),
    edit ? userOptions() : Promise.resolve([]),
  ]);
  return (
    <ProductionView
      from={from}
      tasks={tasks as never}
      needs={needs}
      recipes={recipes.map((r) => ({ value: r.id, label: `${r.name} v${r.version} · выход ${r.yieldQty}` }))}
      entities={entities}
      warehouses={warehouses}
      users={users}
      canEdit={edit}
      showCost={can(ctx, "recipes.view") || can(ctx, "finance.view")}
    />
  );
}
