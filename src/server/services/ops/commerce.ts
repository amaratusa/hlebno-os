import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { syncOrderTelegramStatus } from "@/server/site/telegram-order-status";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertAnyPerm, assertPerm, can, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, forbidden, notFound } from "../../errors";
import { serialize } from "../common";
import type { ResourceDef } from "../resource";
import { todayMsk } from "@/lib/dates";
import { deliveryFee } from "@/lib/pos/preorder";
import { orderPayInclude, orderView, payOf, recomputeOrderPay } from "../order-pay";
import { campaignSchema, customerSchema, deliveryUpdateSchema, deliveryZoneSchema, orderSchema, promoCodeSchema } from "@/lib/schemas-ops";
import type { z } from "zod";
import { newTrackingToken } from "@/lib/delivery/nav-link";
import { isZoneGeometry } from "@/lib/delivery/geo";
import * as deliv from "./delivery-ops";
import { creditOrderBonusesTx } from "../site-api";

// ── Клиенты (персональные данные — 152-ФЗ) ──
export const customerDef: ResourceDef = {
  key: "customers", model: "customer", label: "Клиент", titleField: "name", schema: customerSchema,
  view: ["customers.view"], edit: "customers.edit", orderBy: { name: "asc" },
  include: { _count: { select: { orders: true } }, storefront: {select:{cardNumber:true}} },
  where: async ctx => {
    const point=await assignedOutlet(ctx);
    return point ? {orders:{some:{legalEntityId:point.legalEntityId,outletId:point.id,deliverySimulation:false}}} : undefined;
  },
  prepare: (_c, data, before) => {
    if(before?.storefront && (data.phone!==before.phone || data.email!==before.email || data.pdConsent!==before.pdConsent)) {
      throw badRequest("Подтверждённые контакты покупатель меняет в своём аккаунте");
    }
    // Фиксируем момент получения согласия.
    if (data.pdConsent && !(before?.pdConsent)) data.pdConsentAt = new Date();
    if (!data.pdConsent) data.pdConsentAt = null;
    return data;
  },
  beforeDelete: async (ctx, row) => {
    if(row.storefront && !can(ctx,"settings.manage")) throw forbidden("Удалить профиль покупателя может только администратор с правами на настройки");
    // Удаление по требованию субъекта ПДн: заказы сохраняются обезличенными.
    await db.order.updateMany({ where: { customerId: row.id as string }, data: { customerId: null, recipientName: null, recipientPhone: null } });
  },
};

// ── Зоны доставки ──
export const deliveryZoneDef: ResourceDef = {
  key: "delivery-zones", model: "deliveryZone", label: "Зона доставки", titleField: "name", schema: deliveryZoneSchema,
  view: ["delivery.view", "delivery.own", "orders.view"], edit: "delivery.edit", orderBy: { name: "asc" },
  prepare: (_c, data) => {
    const lat = data.circleLat, lng = data.circleLng, r = data.radiusMeters;
    delete data.circleLat; delete data.circleLng; delete data.radiusMeters;
    if (lat != null && lng != null && r != null) data.geometry = { type: "Circle", center: [lng, lat], radiusMeters: r };
    if (typeof data.geometry === "string" && data.geometry.trim()) {
      try { data.geometry = JSON.parse(data.geometry); } catch { throw badRequest("Границы зоны: некорректный JSON"); }
    }
    if (data.geometry == null || data.geometry === "") { data.geometry = null; return data; }
    if (!isZoneGeometry(data.geometry)) throw badRequest("Границы зоны: полигон или круг с радиусом в метрах");
    return data;
  },
};

// ── Маркетинг ──
export const campaignDef: ResourceDef = {
  key: "campaigns", model: "campaign", label: "Кампания", titleField: "name", schema: campaignSchema,
  view: ["marketing.view"], edit: "marketing.edit", orderBy: { startDate: "desc" },
  include: { promoCodes: { select: { id: true, code: true } } },
};
export const promoCodeDef: ResourceDef = {
  key: "promo-codes", model: "promoCode", label: "Промокод", titleField: "code", schema: promoCodeSchema,
  view: ["marketing.view", "orders.view"], edit: "marketing.edit", orderBy: { createdAt: "desc" },
  include: { campaign: { select: { id: true, name: true } }, _count: { select: { orders: true } } },
};

/** Эффективность: заказы и выручка по промокодам и кампаниям. */
export async function marketingStats(ctx: AuthCtx) {
  assertPerm(ctx, "marketing.view");
  const orders = await db.order.findMany({
    where: { outletId: (await assignedOutlet(ctx))?.id, legalEntityId: { in: ctx.legalEntityIds }, promoCodeId: { not: null }, status: { not: "CANCELLED" } },
    select: { promoCodeId: true, totalKop: true, discountKop: true, promoCode: { select: { campaignId: true } } },
  });
  const byCode = new Map<string, { orders: number; revenueKop: number; discountKop: number }>();
  const byCampaign = new Map<string, { orders: number; revenueKop: number; discountKop: number }>();
  for (const o of orders) {
    const add = (m: typeof byCode, k: string) => {
      const c = m.get(k) ?? { orders: 0, revenueKop: 0, discountKop: 0 };
      c.orders++; c.revenueKop += Number(o.totalKop); c.discountKop += Number(o.discountKop);
      m.set(k, c);
    };
    add(byCode, o.promoCodeId!);
    if (o.promoCode?.campaignId) add(byCampaign, o.promoCode.campaignId);
  }
  return { byCode: Object.fromEntries(byCode), byCampaign: Object.fromEntries(byCampaign) };
}

// ── Заказы ──
const orderInclude = {
  outlet: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true, phone: true } },
  zone: { select: { id: true, name: true } },
  promoCode: { select: { id: true, code: true } },
  lines: true,
  delivery: { include: { courier: { select: { id: true, name: true } } } },
  review: { select: { id: true, score: true, tags: true, comment: true, createdAt: true } },
  ...orderPayInclude,
} as const;

export async function listOrders(ctx: AuthCtx) {
  assertPerm(ctx, "orders.view");
  const point = await assignedOutlet(ctx);
  const rows = await db.order.findMany({ where: { deliverySimulation: false, outletId: point?.id, legalEntityId: { in: ctx.legalEntityIds } }, include: orderInclude, orderBy: { number: "desc" }, take: 2000 });
  return rows.map(orderView);
}

async function loadOrder(ctx: AuthCtx, id: string) {
  const o = await db.order.findUnique({ where: { id }, include: orderInclude });
  if (!o || o.deliverySimulation) throw notFound("Заказ не найден");
  await assertOutlet(ctx, o.outletId, o.legalEntityId);
  return o;
}

export async function getOrder(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "orders.view");
  return orderView(await loadOrder(ctx, id));
}

/** Скидка по промокоду: проверка срока, лимита, активности. */
export async function applyPromo(code: string | null, subtotal: number, excludeOrderId?: string) {
  if (!code) return { promoCodeId: null, discountKop: 0 };
  const p = await db.promoCode.findUnique({ where: { code: code.trim().toUpperCase() } });
  const today = todayMsk();
  if (!p || !p.isActive) throw badRequest("Промокод не найден или неактивен", { fieldErrors: { promoCode: ["Недействителен"] } });
  if (p.validFrom && p.validFrom.toISOString().slice(0, 10) > today) throw badRequest("Промокод ещё не действует", { fieldErrors: { promoCode: ["Не начался"] } });
  if (p.validTo && p.validTo.toISOString().slice(0, 10) < today) throw badRequest("Срок промокода истёк", { fieldErrors: { promoCode: ["Истёк"] } });
  if (p.maxUses !== null) {
    const used = await db.order.count({ where: { promoCodeId: p.id, status: { not: "CANCELLED" }, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) } });
    if (used >= p.maxUses) throw badRequest("Лимит использований промокода исчерпан", { fieldErrors: { promoCode: ["Исчерпан"] } });
  }
  const discount = p.discountBp ? Math.round((subtotal * p.discountBp) / 10000) : Math.min(subtotal, Number(p.discountKop ?? 0));
  return { promoCodeId: p.id, discountKop: discount };
}

async function orderData(ctx: AuthCtx | null, input: z.infer<typeof orderSchema>, excludeOrderId?: string) {
  if (ctx) {
    const point = await assignedOutlet(ctx);
    const outletId = input.outletId ?? point?.id ?? null;
    await assertOutlet(ctx, outletId, input.legalEntityId);
    input = { ...input, outletId };
  }
  if (input.outletId) {
    const o = await db.outlet.findUnique({ where: { id: input.outletId } });
    if (!o || o.legalEntityId !== input.legalEntityId) throw badRequest("Точка другого юрлица", { fieldErrors: { outletId: ["Другое юрлицо"] } });
  }
  const lines = input.lines.map((l) => ({ ...l, amountKop: Math.round((l.qtyMilli * l.priceKop) / 1000) }));
  const subtotal = lines.reduce((s, l) => s + l.amountKop, 0);
  const promo = await applyPromo(input.promoCode, subtotal, excludeOrderId);
  const discount = promo.promoCodeId ? promo.discountKop : input.discountKop;
  let fee = input.isDelivery ? input.deliveryFeeKop : 0;
  if (input.isDelivery && !input.zoneId && input.addressLat != null && input.addressLng != null) {
    const found = await deliv.resolveZone({ outletId: input.outletId, lat: input.addressLat, lng: input.addressLng });
    if (found) input = { ...input, zoneId: found.id };
  }
  if (input.isDelivery && input.zoneId) {
    const z = await db.deliveryZone.findUnique({ where: { id: input.zoneId } });
    if (!z) throw badRequest("Зона доставки не найдена");
    if (z.minOrderKop !== null && subtotal < Number(z.minOrderKop)) throw badRequest(`Минимальная сумма заказа для зоны «${z.name}» — ${Number(z.minOrderKop) / 100} ₽`);
    // Доставка бесплатна от суммы, заданной в зоне (если она задана).
    if (!fee) fee = deliveryFee({ priceKop: Number(z.priceKop), freeFromKop: z.freeFromKop == null ? null : Number(z.freeFromKop) }, Math.max(0, subtotal - discount));
  }
  const total = Math.max(0, subtotal - discount) + fee;
  return {
    scalar: {
      legalEntityId: input.legalEntityId, outletId: input.outletId, customerId: input.customerId, source: input.source, paymentStatus: input.paymentStatus,
      dueAt: input.dueAt ? new Date(input.dueAt) : null, isDelivery: input.isDelivery, address: input.isDelivery ? input.address : null,
      zoneId: input.isDelivery ? input.zoneId : null, deliveryFeeKop: BigInt(fee), discountKop: BigInt(discount), totalKop: BigInt(total),
      promoCodeId: promo.promoCodeId, comment: input.comment,
      addressLat: input.isDelivery ? (input.addressLat ?? null) : null,
      addressLng: input.isDelivery ? (input.addressLng ?? null) : null,
    },
    lines: lines.map((l) => ({ productId: l.productId, name: l.name, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), amountKop: BigInt(l.amountKop) })),
  };
}

export async function createOrder(ctx: AuthCtx, input: z.infer<typeof orderSchema>) {
  assertPerm(ctx, "orders.edit");
  const d = await orderData(ctx, input);
  const o = await db.order.create({
    data: {
      ...d.scalar, createdById: ctx.user.id, lines: { create: d.lines },
      ...(input.isDelivery ? { trackingToken: newTrackingToken(), delivery: { create: { scheduledAt: d.scalar.dueAt, carrier: input.carrier ?? "OWN", cashToCollectKop: BigInt(input.cashToCollectKop ?? 0) } } } : {}),
    },
    include: orderInclude,
  });
  await audit(ctx, "order.created", "order", o.id, { summary: `Заказ №${o.number} на ${Number(o.totalKop) / 100} ₽`, after: o });
  return orderView(o);
}

export async function updateOrder(ctx: AuthCtx, id: string, input: z.infer<typeof orderSchema>) {
  assertPerm(ctx, "orders.edit");
  const before = await loadOrder(ctx, id);
  if (before.status === "DONE" || before.status === "CANCELLED") throw conflict("Закрытый заказ изменить нельзя");
  const d = await orderData(ctx, input, id);
  if (before.payments.length && (before.outletId !== d.scalar.outletId || before.legalEntityId !== d.scalar.legalEntityId)) throw conflict("Нельзя изменить точку или юрлицо заказа с платежами на кассе");
  const o = await db.$transaction(async (tx) => {
    await tx.orderLine.deleteMany({ where: { orderId: id } });
    // Состав изменён: сборка по факту сбрасывается, оплата пересчитывается по платежам на кассе.
    await tx.order.update({ where: { id }, data: { ...d.scalar, assembledAt: null, assembledById: null, orderedTotalKop: null, lines: { create: d.lines } } });
    await recomputeOrderPay(tx, id);
    const upd = await tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
    if (input.isDelivery && !upd.delivery) await tx.delivery.create({ data: { orderId: id, scheduledAt: d.scalar.dueAt, carrier: input.carrier ?? "OWN", cashToCollectKop: BigInt(input.cashToCollectKop ?? 0) } });
    if (input.isDelivery && upd.delivery && before.dueAt?.getTime() !== d.scalar.dueAt?.getTime()) await tx.delivery.update({ where: { orderId: id }, data: { scheduledAt: d.scalar.dueAt } });
    if (input.isDelivery && !upd.trackingToken) await tx.order.update({ where: { id }, data: { trackingToken: newTrackingToken() } });
    if (!input.isDelivery && upd.delivery) await tx.delivery.delete({ where: { orderId: id } });
    return tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
  });
  await audit(ctx, "order.updated", "order", id, { summary: `Заказ №${o.number}`, before, after: o });
  return orderView(o);
}

const ORDER_FLOW: Record<string, string[]> = {
  NEW: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["IN_PRODUCTION", "READY", "CANCELLED", "NEW"],
  IN_PRODUCTION: ["READY", "CANCELLED", "CONFIRMED"],
  READY: ["DELIVERING", "DONE", "CANCELLED", "IN_PRODUCTION"],
  DELIVERING: ["DONE", "READY", "CANCELLED"],
  DONE: [],
  CANCELLED: ["NEW"],
};

export async function setOrderStatus(ctx: AuthCtx, id: string, status: string, reason?: string | null, opts?: { kitchen?: boolean }) {
  // Экран кухни (KDS): пекарь (production.edit) тоже переводит заказ по кухонным статусам.
  if (opts?.kitchen) assertAnyPerm(ctx, "orders.edit", "production.edit");
  else assertPerm(ctx, "orders.edit");
  const o = await loadOrder(ctx, id);
  if (!ORDER_FLOW[o.status]?.includes(status)) throw conflict(`Нельзя перевести заказ из «${o.status}» в «${status}»`);
  if (status === "CANCELLED" && !reason && !o.cancelReason) throw conflict("Укажите причину отмены");
  // Деньги по заказу проходят через кассу: с предоплатой заказ отменяется (возврат) и выдаётся (расчёт) только на ней.
  const pay = payOf(o);
  if (status === "CANCELLED" && pay.prepaidKop > 0 && !o.settledAt) throw conflict("По заказу есть предоплата — отмените его на кассе («Заказы» → заказ → «Отменить с возвратом»), чтобы вернуть деньги чеком");
  if ((status === "DONE") && pay.prepaidKop > 0 && !o.settledAt) throw conflict("По заказу есть предоплата — выдайте его окончательным расчётом на кассе («Заказы» → заказ → «Выдать и рассчитать»)");
  if (status === "DONE" && o.delivery && o.delivery.status !== "DELIVERED" && o.delivery.status !== "CANCELLED" && o.delivery.carrier === "OWN") deliv.assertCashCollected(o.delivery);
  await db.$transaction(async tx => {
    const u = await tx.order.updateMany({ where: { id, status: o.status }, data: { status: status as never, ...(status === "CANCELLED" ? { cancelReason: reason ?? o.cancelReason } : {}) } });
    if (!u.count) throw conflict("Заказ уже изменили — обновите страницу");
    await recomputeOrderPay(tx, id);
    if (status === "DONE") await creditOrderBonusesTx(tx, id);
    if (o.isDelivery && status === "DELIVERING") {
      // «Передан в доставку» — карточка в разделе «Доставка» тоже уходит в путь (или создаётся, если её не было).
      if (!o.delivery) await tx.delivery.create({ data: { orderId: id, carrier: "OWN", status: "IN_TRANSIT", cashToCollectKop: BigInt(0) } });
      else if (["PLANNED", "ASSIGNED", "PICKED_UP"].includes(o.delivery.status)) await tx.delivery.update({ where: { orderId: id }, data: { status: "IN_TRANSIT" } });
    }
    if (o.delivery && status === "READY" && o.status === "DELIVERING" && o.delivery.status === "IN_TRANSIT") {
      await tx.delivery.update({ where: { orderId: id }, data: { status: o.delivery.courierId ? "ASSIGNED" : "PLANNED" } });
    }
    if (o.delivery) {
      if (status === "CANCELLED") await tx.delivery.update({ where: { orderId: id }, data: { status: "CANCELLED", deliveredAt: null } });
      if (status === "DONE" && o.delivery.status !== "DELIVERED") await tx.delivery.update({ where: { orderId: id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
      if (status === "NEW" && o.status === "CANCELLED" && o.delivery.status === "CANCELLED") {
        await tx.delivery.update({ where: { orderId: id }, data: { status: o.delivery.courierId ? "ASSIGNED" : "PLANNED", deliveredAt: null } });
      }
    }
  });
  await syncOrderTelegramStatus(id);
  await audit(ctx, "order.status", "order", id, { summary: `Заказ №${o.number}: ${o.status} → ${status}${opts?.kitchen ? " (экран кухни)" : ""}` });
  if (opts?.kitchen && !can(ctx, "orders.view")) return { id, status };
  return getOrder(ctx, id);
}

export async function deleteOrder(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "orders.edit");
  const o = await loadOrder(ctx, id);
  if (o.status !== "NEW" && o.status !== "CANCELLED") throw conflict("Удалить можно только новый или отменённый заказ");
  if (o.payments.length) throw conflict("По заказу были платежи на кассе — удалить его нельзя, чеки должны остаться в учёте");
  await db.order.delete({ where: { id } });
  await audit(ctx, "order.deleted", "order", id, { summary: `Заказ №${o.number}`, before: o });
  return { ok: true };
}

/** Заказ с сайта ладно. (по ключу SITE_API_KEY). Идемпотентно по externalId. */
export async function createSiteOrder(input: z.infer<typeof orderSchema> & { externalId: string; customer?: { name: string; phone?: string | null; email?: string | null; pdConsent: boolean } }) {
  const existing = await db.order.findUnique({ where: { externalId: input.externalId } });
  if (existing?.deliverySimulation) throw conflict("Этот внешний идентификатор зарезервирован");
  if (existing) return { id: existing.id, number: existing.number, status: existing.status, duplicate: true };
  let customerId: string | null = null;
  if (input.customer) {
    if (!input.customer.pdConsent) throw badRequest("Без согласия на обработку ПДн контакты клиента не сохраняются (152-ФЗ)");
    const found = input.customer.phone ? await db.customer.findFirst({ where: { phone: input.customer.phone } }) : null;
    customerId = found?.id ?? (await db.customer.create({ data: { name: input.customer.name, phone: input.customer.phone ?? null, email: input.customer.email ?? null, pdConsent: true, pdConsentAt: new Date() } })).id;
  }
  const d = await orderData(null, { ...input, source: "SITE", customerId });
  const o = await db.order.create({
    data: { ...d.scalar, externalId: input.externalId, trackingToken: input.isDelivery ? newTrackingToken() : undefined, lines: { create: d.lines }, ...(input.isDelivery ? { delivery: { create: { scheduledAt: d.scalar.dueAt, carrier: input.carrier ?? "OWN", cashToCollectKop: BigInt(input.cashToCollectKop ?? 0) } } } : {}) },
  });
  await audit(null, "order.site", "order", o.id, { summary: `Заказ с сайта №${o.number} (${input.externalId})` });
  return { id: o.id, number: o.number, status: o.status, totalKop: Number(o.totalKop), duplicate: false };
}

export async function siteOrderStatus(externalId: string) {
  const o = await db.order.findUnique({ where: { externalId }, include: { delivery: true } });
  if (!o || o.deliverySimulation) throw notFound("Заказ не найден");
  return { number: o.number, status: o.status, paymentStatus: o.paymentStatus, delivery: o.delivery ? { status: o.delivery.status, deliveredAt: o.delivery.deliveredAt } : null };
}

// ── Доставка ──
export async function listDeliveries(ctx: AuthCtx) {
  assertAnyPerm(ctx, "delivery.view", "delivery.own");
  const point = await deliv.fixedOutlet(ctx);
  const shift = !can(ctx, "delivery.view") ? await deliv.currentCourierShift(ctx) : null;
  const own = !can(ctx, "delivery.view");
  if (own && (!shift || (point && shift.outletId !== point))) return [];
  const rows = await db.delivery.findMany({
    where: { order: { deliverySimulation: false, outletId: own ? shift!.outletId : point ?? undefined, legalEntityId: { in: ctx.legalEntityIds } }, ...(own ? { courierId: ctx.user.id, carrier: "OWN" } : {}) },
    include: {
      courier: { select: { id: true, name: true } },
      order: { select: { id: true, number: true, address: true, addressLat: true, addressLng: true, dueAt: true, totalKop: true, paymentStatus: true, comment: true, status: true, source: true, trackingToken: true, zone: { select: { name: true } }, customer: { select: { name: true, phone: true } }, outlet: { select: { id: true, name: true, lat: true, lng: true, address: true } } } },
    },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return serialize(rows);
}

export async function updateDelivery(ctx: AuthCtx, id: string, input: z.infer<typeof deliveryUpdateSchema>) {
  assertAnyPerm(ctx, "delivery.edit", "delivery.own");
  const d = await db.delivery.findUnique({ where: { id }, include: { order: true } });
  if (!d || d.order.deliverySimulation) throw notFound("Доставка не найдена");
  await assertOutlet(ctx, d.order.outletId, d.order.legalEntityId);
  const full = can(ctx, "delivery.edit");
  if (!full) {
    return deliv.applyCourierStatus(ctx, id, { status: input.status, comment: input.comment, problemReason: input.problemReason, expectedStatus: input.expectedStatus });
  }
  deliv.assertExpectedDeliveryStatus(d, input.expectedStatus);
  if (input.status === "DELIVERED" && d.status !== "DELIVERED" && d.carrier === "OWN") deliv.assertCashCollected(d);
  if (full && input.courierId) {
    if (!d.order.outletId) throw badRequest("Сначала выберите точку заказа");
    const u = await db.user.findFirst({
      where: { id: input.courierId, isActive: true, role: "COURIER", memberships: { some: { legalEntityId: d.order.legalEntityId } } },
      include: { employee: { select: { status: true, outletId: true } } },
    });
    if (!u || (u.employee && (u.employee.status !== "ACTIVE" || (u.employee.outletId && u.employee.outletId !== d.order.outletId)))) {
      throw badRequest("Курьер недоступен для этой точки");
    }
  }
  const data: Record<string, unknown> = { status: input.status };
  if (full) {
    data.courierId = input.courierId;
    data.scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
    if (input.courierId && input.status === "PLANNED") data.status = "ASSIGNED";
  }
  data.comment = input.comment;
  if (input.status === "DELIVERED") data.deliveredAt = new Date();
  const upd = await db.$transaction(async tx => {
    const next = (input.status === "IN_TRANSIT" || input.status === "PICKED_UP") && ["READY", "CONFIRMED", "IN_PRODUCTION"].includes(d.order.status) ? "DELIVERING"
      : input.status === "DELIVERED" && d.order.status !== "CANCELLED" && !(Number(d.order.prepaidKop) > 0 && !d.order.settledAt) ? "DONE"
      : null;
    if (next) {
      const updated = await tx.order.updateMany({ where: { id: d.orderId, status: d.order.status }, data: { status: next } });
      if (!updated.count) throw conflict("Заказ изменился — обновите страницу");
      if (next === "DONE") await creditOrderBonusesTx(tx, d.orderId);
    }
    return tx.delivery.update({ where: { id }, data });
  });
  if (input.status === "DELIVERED") await deliv.accrueDeliveryPay(id);
  await audit(ctx, "delivery.updated", "delivery", id, { summary: `Заказ №${d.order.number}: ${d.status} → ${upd.status}`, before: d, after: upd });
  return serialize(upd);
}
