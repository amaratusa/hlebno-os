import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { currentOutletId } from "@/server/auth/outlet";
import { can } from "@/server/auth/context";
import { dashboardData } from "@/server/services/misc";
import { financeReport } from "@/server/services/finance";
import { db } from "@/server/db";
import { addDays, startOfMonth, todayMsk } from "@/lib/dates";
import { DashboardView } from "./dashboard-view";
import { opsDashboard } from "@/server/services/ops/insights";
import { onboardingState } from "@/server/services/ops/onboarding";
import { budgetReport } from "@/server/services/ops/plan";
import { monthKey } from "@/lib/dates";

export const metadata: Metadata = { title: "Главная" };

const PERIODS = {
  month: { label: "Этот месяц", from: (t: string) => startOfMonth(t) },
  "30d": { label: "30 дней", from: (t: string) => addDays(t, -29) },
  quarter: { label: "90 дней", from: (t: string) => addDays(t, -89) },
  year: { label: "С начала года", from: (t: string) => t.slice(0, 4) + "-01-01" },
} as const;
type PeriodKey = keyof typeof PERIODS;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const ctx = await requirePagePerm("dashboard.view");
  const sp = await searchParams;
  const period: PeriodKey = sp.period && sp.period in PERIODS ? (sp.period as PeriodKey) : "month";
  const today = todayMsk();
  const from = PERIODS[period].from(today);
  const outletId = await currentOutletId();
  const [data, finance, user, ops, onboarding, budget] = await Promise.all([
    dashboardData(ctx),
    can(ctx, "finance.view") ? financeReport(ctx, { from, to: today, outletId: outletId ?? undefined }) : Promise.resolve(null),
    db.user.findUnique({ where: { id: ctx.user.id }, select: { dashboardWidgets: true } }),
    opsDashboard(ctx),
    onboardingState(ctx),
    can(ctx, "finance.view") ? budgetReport(ctx, monthKey(today)) : Promise.resolve(null),
  ]);
  const upcomingDeliveries = data.projects.length
    ? await db.budgetItem.findMany({
        where: { project: { legalEntityId: { in: ctx.legalEntityIds } }, status: { in: ["PLANNED", "APPROVED", "ORDERED"] }, deliveryDate: { gte: new Date(today + "T00:00:00Z") } },
        include: { supplier: { select: { name: true } }, project: { select: { id: true, name: true } } },
        orderBy: { deliveryDate: "asc" },
        take: 6,
      })
    : [];
  return (
    <DashboardView
      userName={ctx.user.name}
      period={period}
      periods={Object.entries(PERIODS).map(([k, v]) => ({ key: k, label: v.label }))}
      range={{ from, to: today }}
      data={data}
      finance={finance}
      canFinance={can(ctx, "finance.view")}
      canOpening={can(ctx, "opening.view")}
      widgets={Array.isArray(user?.dashboardWidgets) ? (user.dashboardWidgets as string[]) : null}
      ops={JSON.parse(JSON.stringify(ops))}
      onboarding={onboarding}
      budget={budget?.totals ?? null}
      deliveries={upcomingDeliveries.map((d) => ({ id: d.id, name: d.name, date: d.deliveryDate!.toISOString().slice(0, 10), supplier: d.supplier?.name ?? null, projectId: d.project.id }))}
    />
  );
}
