import { db } from "../../db";
import { assertAnyPerm, can, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, notFound } from "../../errors";
import { fixedOutlet } from "./delivery-ops";
import { setOrderStatus } from "./commerce";

/** Статусы, которые видит экран кухни. */
const KDS_OPEN = ["NEW", "CONFIRMED", "IN_PRODUCTION"] as const;
/** «Готовые» показываем за последние 12 часов (смена), чтобы колонка не копила старые заказы. */
const READY_WINDOW_MS = 12 * 3600 * 1000;

export type KdsScope = "kitchen" | "all";

const SOURCE_LABELS: Record<string, string> = {
  SITE: "Сайт", PHONE: "Вручную", OUTLET: "Касса", MESSENGER: "Мессенджер", YANDEX_EDA: "Яндекс Еда", KUPER: "Купер", OTHER: "Другое",
};

function qtyText(qtyMilli: number) {
  const q = qtyMilli / 1000;
  return Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, "").replace(/\.$/, "").replace(".", ",");
}

export async function listKdsOrders(ctx: AuthCtx, scope: KdsScope) {
  assertAnyPerm(ctx, "orders.view", "production.view");
  const scoped = await fixedOutlet(ctx);
  const readySince = new Date(Date.now() - READY_WINDOW_MS);
  const rows = await db.order.findMany({
    where: {
      deliverySimulation: false,
      legalEntityId: { in: ctx.legalEntityIds },
      ...(scoped ? { outletId: scoped } : {}),
      OR: [
        { status: { in: [...KDS_OPEN] } },
        { status: "READY", updatedAt: { gte: readySince } },
      ],
    },
    include: {
      outlet: { select: { id: true, name: true } },
      customer: { select: { id: true, name: true } },
      lines: { include: { product: { select: { needsKitchen: true, unit: true } } }, orderBy: { id: "asc" } },
    },
    orderBy: [{ createdAt: "asc" }, { number: "asc" }],
    take: 300,
  });
  const orders = rows.map((o) => {
    const lines = o.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      name: l.name,
      qty: (l.packedQtyMilli ?? l.qtyMilli) / 1000,
      qtyText: qtyText(l.packedQtyMilli ?? l.qtyMilli),
      unit: l.product?.unit ?? "шт",
      needsKitchen: l.product?.needsKitchen ?? false,
    }));
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      source: o.source,
      channel: SOURCE_LABELS[o.source] ?? o.source,
      fulfillment: o.isDelivery ? "DELIVERY" : "PICKUP",
      createdAt: o.createdAt.toISOString(),
      dueAt: o.dueAt ? o.dueAt.toISOString() : null,
      updatedAt: o.updatedAt.toISOString(),
      comment: o.comment,
      customerName: o.recipientName ?? o.customer?.name ?? null,
      outlet: o.outlet,
      hasKitchenItems: lines.some((l) => l.needsKitchen),
      lines,
    };
  });
  const filtered = scope === "all" ? orders : orders.filter((o) => o.hasKitchenItems);
  return {
    scope,
    serverTime: new Date().toISOString(),
    canChangeStatus: can(ctx, "orders.edit") || can(ctx, "production.edit"),
    orders: filtered,
  };
}

const KDS_TARGETS = ["IN_PRODUCTION", "READY"] as const;
export type KdsTarget = (typeof KDS_TARGETS)[number];

/**
 * Смена статуса с экрана кухни. Переходы идут по той же цепочке, что и в «Заказах» (setOrderStatus):
 * NEW → CONFIRMED → IN_PRODUCTION («Готовлю»), IN_PRODUCTION → READY («Готово»), READY → IN_PRODUCTION (вернуть).
 */
export async function setKdsStatus(ctx: AuthCtx, id: string, target: string) {
  assertAnyPerm(ctx, "orders.edit", "production.edit");
  if (!KDS_TARGETS.includes(target as KdsTarget)) throw badRequest("Экран кухни переводит заказ только в «Готовится» или «Готов»");
  const o = await db.order.findUnique({ where: { id }, select: { id: true, status: true, deliverySimulation: true } });
  if (!o || o.deliverySimulation) throw notFound("Заказ не найден");
  const path: string[] = [];
  if (target === "IN_PRODUCTION") {
    if (o.status === "NEW") path.push("CONFIRMED", "IN_PRODUCTION");
    else if (o.status === "CONFIRMED" || o.status === "READY") path.push("IN_PRODUCTION");
    else if (o.status === "IN_PRODUCTION") return { id, status: o.status, unchanged: true };
  } else {
    if (o.status === "IN_PRODUCTION" || o.status === "CONFIRMED") path.push("READY");
    else if (o.status === "NEW") path.push("CONFIRMED", "READY");
    else if (o.status === "READY") return { id, status: o.status, unchanged: true };
  }
  if (!path.length) throw conflict("Заказ в статусе «" + o.status + "» нельзя перевести с экрана кухни");
  for (const s of path) await setOrderStatus(ctx, id, s, null, { kitchen: true });
  const fresh = await db.order.findUnique({ where: { id }, select: { id: true, number: true, status: true, updatedAt: true } });
  return { id, number: fresh?.number, status: fresh?.status, updatedAt: fresh?.updatedAt.toISOString() };
}
