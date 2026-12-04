import { assignedOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { can, type AuthCtx } from "../../auth/context";
import { computeBalances } from "./stock";
import { summarize, type SaleLite } from "@/lib/calc/sales";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";

const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

export async function salesLite(ctx: AuthCtx, from: string, to: string): Promise<SaleLite[]> {
  const outletId = (await assignedOutlet(ctx))?.id;
  const rows = await db.sale.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, outletId, soldAt: { gte: mskStart(from), lt: mskStart(addDays(to, 1)) } },
    include: { lines: true },
  });
  return rows.map((s) => ({
    outletId: s.outletId, soldAt: s.soldAt.toISOString(), totalKop: Number(s.totalKop), discountKop: Number(s.discountKop), paymentMethod: s.paymentMethod, isReturn: s.isReturn,
    lines: s.lines.map((l) => ({ productId: l.productId, name: l.name, category: l.category, qtyMilli: l.qtyMilli, amountKop: Number(l.amountKop), costKop: l.costKop === null ? null : Number(l.costKop) })),
  }));
}

export async function criticalStock(ctx: AuthCtx) {
  const point = await assignedOutlet(ctx);
  const [items, bal] = await Promise.all([db.stockItem.findMany({ where: { isArchived: false, minQtyMilli: { not: null } } }), computeBalances(ctx.legalEntityIds, undefined, point?.id)]);
  const total = new Map<string, number>();
  for (const b of bal) total.set(b.itemId, (total.get(b.itemId) ?? 0) + b.qtyMilli);
  return items.filter((i) => (total.get(i.id) ?? 0) < (i.minQtyMilli ?? 0)).map((i) => ({ id: i.id, name: i.name, unit: i.unit, onHandMilli: total.get(i.id) ?? 0, minMilli: i.minQtyMilli ?? 0 }));
}

/** Операционные показатели для главной панели. Каждый блок — только при наличии прав. */
export async function opsDashboard(ctx: AuthCtx) {
  const point = await assignedOutlet(ctx);
  const today = todayMsk();
  const out: Record<string, unknown> = {};
  if (can(ctx, "sales.view")) {
    const [day, week, prevWeek] = await Promise.all([salesLite(ctx, today, today), salesLite(ctx, addDays(today, -6), today), salesLite(ctx, addDays(today, -13), addDays(today, -7))]);
    const d = summarize(day), w = summarize(week), pw = summarize(prevWeek);
    out.sales = {
      todayKop: d.netKop, todayChecks: d.checks, weekKop: w.netKop, prevWeekKop: pw.netKop, avgCheckKop: w.avgCheckKop,
      byDay: w.byDay, top: w.byProduct.slice(0, 5).map((p) => ({ name: p.name, amountKop: p.amountKop, qtyMilli: p.qtyMilli })), hasData: week.length > 0 || prevWeek.length > 0,
    };
  }
  if (can(ctx, "warehouse.view") || can(ctx, "purchasing.view")) out.criticalStock = await criticalStock(ctx);
  if (can(ctx, "orders.view")) {
    const [open, dueToday] = await Promise.all([
      db.order.count({ where: { deliverySimulation: false, outletId: point?.id, legalEntityId: { in: ctx.legalEntityIds }, status: { in: ["NEW", "CONFIRMED", "IN_PRODUCTION", "READY", "DELIVERING"] } } }),
      db.order.count({ where: { deliverySimulation: false, outletId: point?.id, legalEntityId: { in: ctx.legalEntityIds }, status: { notIn: ["DONE", "CANCELLED"] }, dueAt: { gte: mskStart(today), lt: mskStart(addDays(today, 1)) } } }),
    ]);
    out.orders = { open, dueToday };
  }
  if (can(ctx, "delivery.view") || can(ctx, "delivery.own")) {
    out.deliveries = await db.delivery.count({
      where: { order: { deliverySimulation: false, outletId: point?.id, legalEntityId: { in: ctx.legalEntityIds } }, status: { in: ["PLANNED", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "PROBLEM"] }, ...(can(ctx, "delivery.view") ? {} : { courierId: ctx.user.id }) },
    });
  }
  if (can(ctx, "production.view")) {
    const tasks = await db.productionTask.findMany({ where: { warehouse: point ? { outletId: point.id } : undefined, legalEntityId: { in: ctx.legalEntityIds }, date: parseDateOnly(today) }, include: { recipe: { select: { name: true } } } });
    out.production = { total: tasks.length, done: tasks.filter((t) => t.status === "DONE").length, items: tasks.map((t) => ({ id: t.id, name: t.recipe.name, plannedQty: t.plannedQty, actualQty: t.actualQty, status: t.status })) };
  }
  if (can(ctx, "tasks.view")) {
    out.myTasks = await db.workTask.findMany({ where: { assigneeId: ctx.user.id, outletId: point?.id, status: { not: "DONE" } }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }], take: 6, select: { id: true, title: true, dueDate: true, priority: true, status: true } });
  }
  return out;
}

/** Сводка дня для Telegram: только агрегаты, без персональных данных. */
export async function dailyDigestText(ctx: AuthCtx) {
  const point = await assignedOutlet(ctx);
  const today = todayMsk();
  const lines = [`ХЛЕБНО OS — сводка на ${today.split("-").reverse().join(".")}`];
  const s = summarize(await salesLite(ctx, today, today));
  lines.push(s.checks ? `Выручка: ${(s.netKop / 100).toLocaleString("ru-RU")} ₽, чеков ${s.checks}, средний чек ${((s.avgCheckKop ?? 0) / 100).toLocaleString("ru-RU")} ₽` : "Продаж за сегодня в системе нет");
  const crit = await criticalStock(ctx);
  lines.push(crit.length ? `Ниже минимума: ${crit.slice(0, 10).map((c) => c.name).join(", ")}${crit.length > 10 ? "…" : ""}` : "Критических остатков нет");
  const orders = await db.order.count({ where: { deliverySimulation: false, outletId: point?.id, legalEntityId: { in: ctx.legalEntityIds }, status: { in: ["NEW", "CONFIRMED"] } } });
  lines.push(`Новых и подтверждённых заказов: ${orders}`);
  const pending = can(ctx, "finance.view") ? await db.transaction.count({ where: { legalEntityId: { in: ctx.legalEntityIds }, outletId: point?.id, status: "PENDING_APPROVAL" } }) : 0;
  if (pending) lines.push(`Расходов на согласовании: ${pending}`);
  return lines.join("\n");
}
