import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { financeBudgetDef } from "@/server/services/ops/people";
import { budgetReport } from "@/server/services/ops/plan";
import { financeCategoryOptions, legalEntityOptions, outletOptions } from "@/server/options";
import { monthKey, todayMsk } from "@/lib/dates";
import { BudgetView } from "./budget-view";

export const metadata: Metadata = { title: "Бюджет" };

export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await requirePagePerm("finance.view");
  const sp = await searchParams;
  const month = sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : monthKey(todayMsk());
  const [report, lines, cats, entities, outlets] = await Promise.all([
    budgetReport(ctx, month), listResource(ctx, financeBudgetDef), financeCategoryOptions(), legalEntityOptions(ctx), outletOptions(ctx),
  ]);
  return (
    <BudgetView
      month={month}
      report={report as never}
      lines={(lines as { month: string }[]).filter((l) => l.month === month) as never}
      opts={{ cats, entities, outlets }}
      canEdit={can(ctx, "finance.edit")}
    />
  );
}
