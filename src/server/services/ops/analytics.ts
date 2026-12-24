import { assignedOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { salesLite } from "./insights";
import { summarize } from "@/lib/calc/sales";
import { addMonths, parseDateOnly, startOfMonth, todayMsk } from "@/lib/dates";

/** Прогноз следующего месяца: среднее последних 3 полных месяцев (простая модель, помечается как прогноз). */
export function movingAverageForecast(values: number[], window = 3): number | null {
  const v = values.filter((x) => x > 0);
  if (v.length < window) return null;
  const last = v.slice(-window);
  return Math.round(last.reduce((s, x) => s + x, 0) / window);
}

export async function networkAnalytics(ctx: AuthCtx) {
  assertPerm(ctx, "analytics.view");
  const point = await assignedOutlet(ctx);
  const today = todayMsk();
  const from = startOfMonth(addMonths(today, -11));
  const out: Record<string, unknown> = { period: { from, to: today } };
  const outlets = await db.outlet.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, id: point?.id }, select: { id: true, name: true, status: true } });
  if (can(ctx, "sales.view")) {
    const sales = await salesLite(ctx, from, today);
    const monthly = new Map<string, number>();
    for (const s of sales) {
      const m = new Date(new Date(s.soldAt).getTime() + 3 * 3600_000).toISOString().slice(0, 7);
      monthly.set(m, (monthly.get(m) ?? 0) + (s.isReturn ? -s.totalKop : s.totalKop));
    }
    const months: { month: string; kop: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const m = addMonths(startOfMonth(today), -i).slice(0, 7);
      months.push({ month: m, kop: monthly.get(m) ?? 0 });
    }
    const full = months.slice(0, -1).map((m) => m.kop);
    const byOutlet = outlets.map((o) => {
      const s = summarize(sales.filter((x) => x.outletId === o.id));
      return { id: o.id, name: o.name, status: o.status, netKop: s.netKop, checks: s.checks, avgCheckKop: s.avgCheckKop, returnsKop: s.returnsKop };
    });
    out.sales = { months, forecastNextKop: movingAverageForecast(full), byOutlet, hasData: sales.length > 0, categories: summarize(sales).byCategory.slice(0, 10) };
  }
  if (can(ctx, "purchasing.view")) {
    const pos = await db.purchaseOrder.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, warehouse: point ? { outletId: point.id } : undefined, status: "RECEIVED", date: { gte: parseDateOnly(from) } }, include: { supplier: true, lines: true } });
    const by = new Map<string, { name: string; kop: number; orders: number }>();
    for (const p of pos) {
      const cur = by.get(p.supplierId) ?? { name: p.supplier.name, kop: 0, orders: 0 };
      cur.kop += p.lines.reduce((s, l) => s + Math.round((l.receivedMilli * Number(l.priceKop)) / 1000), 0);
      cur.orders++;
      by.set(p.supplierId, cur);
    }
    out.purchases = [...by.values()].sort((a, b) => b.kop - a.kop);
  }
  if (can(ctx, "production.view")) {
    const done = await db.productionTask.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, warehouse: point ? { outletId: point.id } : undefined, status: "DONE", date: { gte: parseDateOnly(from) } }, include: { recipe: { select: { name: true } } } });
    const by = new Map<string, { name: string; planned: number; actual: number; defect: number }>();
    for (const t of done) {
      const cur = by.get(t.recipe.name) ?? { name: t.recipe.name, planned: 0, actual: 0, defect: 0 };
      cur.planned += t.plannedQty; cur.actual += t.actualQty ?? 0; cur.defect += t.defectQty ?? 0;
      by.set(t.recipe.name, cur);
    }
    out.production = [...by.values()].map((r) => ({ ...r, defectBp: r.actual + r.defect > 0 ? Math.round((r.defect * 10000) / (r.actual + r.defect)) : null, planBp: r.planned > 0 ? Math.round((r.actual * 10000) / r.planned) : null })).sort((a, b) => b.actual - a.actual);
  }
  const reviewRows = await db.orderReview.findMany({
    where: {
      order: {
        legalEntityId: { in: ctx.legalEntityIds },
        ...(point ? { outletId: point.id } : {}),
        deliverySimulation: false,
      },
    },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: {
      order: { select: { id: true, number: true, recipientName: true, isDelivery: true } },
      customer: { select: { id: true, name: true } },
    },
  });
  const totalReviews = reviewRows.length;
  const sumScore = reviewRows.reduce((acc, r) => acc + r.score, 0);
  const avgScore = totalReviews > 0 ? Math.round((sumScore / totalReviews) * 100) / 100 : null;
  const positiveCount = reviewRows.filter((r) => r.score >= 4).length;
  const negativeCount = totalReviews - positiveCount;
  const positivePct = totalReviews > 0 ? Math.round((positiveCount / totalReviews) * 100) : null;
  const distMap = new Map<number, number>([[5, 0], [4, 0], [3, 0], [2, 0], [1, 0]]);
  const posTags = new Map<string, number>();
  const negTags = new Map<string, number>();
  for (const r of reviewRows) {
    distMap.set(r.score, (distMap.get(r.score) ?? 0) + 1);
    const bag = r.score >= 4 ? posTags : negTags;
    for (const t of r.tags) bag.set(t, (bag.get(t) ?? 0) + 1);
  }
  out.reviews = {
    total: totalReviews,
    avgScore,
    positiveCount,
    positivePct,
    negativeCount,
    distribution: [5, 4, 3, 2, 1].map((score) => ({ score, count: distMap.get(score) ?? 0 })),
    topPositiveTags: [...posTags.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    topNegativeTags: [...negTags.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    items: reviewRows.slice(0, 100).map((r) => ({
      id: r.id,
      orderId: r.order.id,
      orderNumber: r.order.number,
      isDelivery: r.order.isDelivery,
      customerName: r.customer?.name ?? r.order.recipientName ?? "Гость сайта",
      score: r.score,
      tags: r.tags,
      comment: r.comment,
      createdAt: r.createdAt.toISOString(),
    })),
  };
  return out;
}
