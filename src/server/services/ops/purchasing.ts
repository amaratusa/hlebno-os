import { isPurchaseReceiptComplete } from "@/lib/calc/purchase-receipt";
import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertAnyPerm, assertEntity, assertPerm, can, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, forbidden, notFound } from "../../errors";
import { serialize } from "../common";
import { computeBalances } from "./stock";
import { purchaseNeed } from "@/lib/calc/stock";
import { scaleIngredients } from "@/lib/calc/recipe";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { purchaseOrderSchema, receiveSchema } from "@/lib/schemas-ops";
import type { z } from "zod";

const include = {
  supplier: { select: { id: true, name: true, email: true, phone: true } },
  warehouse: { select: { id: true, name: true, outletId: true } },
  lines: { include: { item: { select: { id: true, name: true, unit: true } } } },
};

function totals<T extends { lines: { qtyMilli: number; priceKop: bigint }[] }>(o: T) {
  const totalKop = o.lines.reduce((s, l) => s + Math.round((l.qtyMilli * Number(l.priceKop)) / 1000), 0);
  return { ...serialize(o), totalKop };
}

export async function listPurchaseOrders(ctx: AuthCtx) {
  assertPerm(ctx, "purchasing.view");
  const point = await assignedOutlet(ctx);
  const rows = await db.purchaseOrder.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, warehouse: point ? { outletId: point.id } : undefined }, include, orderBy: { number: "desc" } });
  return rows.map(totals);
}

async function load(ctx: AuthCtx, id: string) {
  const o = await db.purchaseOrder.findUnique({ where: { id }, include });
  if (!o) throw notFound("Заявка не найдена");
  await assertOutlet(ctx, o.warehouse.outletId, o.legalEntityId);
  return o;
}

export async function getPurchaseOrder(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "purchasing.view");
  return totals(await load(ctx, id));
}

async function checkRefs(ctx: AuthCtx, input: z.infer<typeof purchaseOrderSchema>) {
  assertEntity(ctx, input.legalEntityId);
  const w = await db.warehouse.findUnique({ where: { id: input.warehouseId } });
  if (!w || w.legalEntityId !== input.legalEntityId) throw badRequest("Склад не относится к выбранному юрлицу", { fieldErrors: { warehouseId: ["Другое юрлицо"] } });
  await assertOutlet(ctx, w.outletId, w.legalEntityId);
  if (!(await db.supplier.findUnique({ where: { id: input.supplierId } }))) throw notFound("Поставщик не найден");
}

export async function createPurchaseOrder(ctx: AuthCtx, input: z.infer<typeof purchaseOrderSchema>) {
  assertPerm(ctx, "purchasing.edit");
  await checkRefs(ctx, input);
  const o = await db.purchaseOrder.create({
    data: {
      legalEntityId: input.legalEntityId, supplierId: input.supplierId, warehouseId: input.warehouseId,
      date: parseDateOnly(input.date), expectedDate: input.expectedDate ? parseDateOnly(input.expectedDate) : null, comment: input.comment, createdById: ctx.user.id,
      lines: { create: input.lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop) })) },
    },
    include,
  });
  await audit(ctx, "purchase.created", "purchaseOrder", o.id, { summary: `Заявка №${o.number} — ${o.supplier.name}`, after: totals(o) });
  return totals(o);
}

export async function updatePurchaseOrder(ctx: AuthCtx, id: string, input: z.infer<typeof purchaseOrderSchema>) {
  assertPerm(ctx, "purchasing.edit");
  const before = await load(ctx, id);
  if (before.status !== "DRAFT") throw conflict("Изменять можно только черновик заявки");
  await checkRefs(ctx, input);
  const o = await db.$transaction(async (tx) => {
    await tx.purchaseOrderLine.deleteMany({ where: { orderId: id } });
    return tx.purchaseOrder.update({
      where: { id },
      data: {
        legalEntityId: input.legalEntityId, supplierId: input.supplierId, warehouseId: input.warehouseId,
        date: parseDateOnly(input.date), expectedDate: input.expectedDate ? parseDateOnly(input.expectedDate) : null, comment: input.comment,
        lines: { create: input.lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop) })) },
      },
      include,
    });
  });
  await audit(ctx, "purchase.updated", "purchaseOrder", id, { summary: `Заявка №${o.number}`, before: totals(before), after: totals(o) });
  return totals(o);
}

const TRANSITIONS: Record<string, { from: string[]; perm: "purchasing.edit" | "purchasing.approve"; data: (uid: string) => Record<string, unknown>; label: string }> = {
  approve: { from: ["DRAFT"], perm: "purchasing.approve", data: (uid) => ({ status: "APPROVED", approvedById: uid, approvedAt: new Date() }), label: "подтверждена" },
  // «Отправлена» — отметка ответственного, что заявка передана поставщику (система сама ничего не отправляет).
  send: { from: ["APPROVED"], perm: "purchasing.approve", data: () => ({ status: "SENT", sentAt: new Date() }), label: "отмечена как отправленная" },
  cancel: { from: ["DRAFT", "APPROVED", "SENT"], perm: "purchasing.edit", data: () => ({ status: "CANCELLED" }), label: "отменена" },
  reopen: { from: ["CANCELLED"], perm: "purchasing.edit", data: () => ({ status: "DRAFT", approvedById: null, approvedAt: null, sentAt: null }), label: "возвращена в черновик" },
};

export async function transitionPurchaseOrder(ctx: AuthCtx, id: string, action: string) {
  const t = TRANSITIONS[action];
  if (!t) throw badRequest("Неизвестное действие");
  assertPerm(ctx, t.perm);
  const o = await load(ctx, id);
  if (!t.from.includes(o.status)) throw conflict(`Действие недоступно для заявки в статусе ${o.status}`);
  if (action === "cancel" && o.lines.some((l) => l.receivedMilli > 0)) throw conflict("По заявке уже есть приёмка");
  const upd = await db.purchaseOrder.updateMany({ where: { id, status: o.status, ...(action === "cancel" ? { lines: { none: { receivedMilli: { gt: 0 } } } } : {}) }, data: t.data(ctx.user.id) as never });
  if (upd.count === 0) throw conflict("Заявку уже изменили — обновите страницу");
  await audit(ctx, `purchase.${action}`, "purchaseOrder", id, { summary: `Заявка №${o.number} ${t.label}` });
  return getPurchaseOrder(ctx, id);
}

export async function deletePurchaseOrder(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "purchasing.edit");
  const o = await load(ctx, id);
  if (o.status !== "DRAFT" && o.status !== "CANCELLED") throw conflict("Удалить можно только черновик или отменённую заявку");
  if (o.lines.some((l) => l.receivedMilli > 0)) throw conflict("По заявке есть приёмка");
  await db.purchaseOrder.delete({ where: { id } });
  await audit(ctx, "purchase.deleted", "purchaseOrder", id, { summary: `Заявка №${o.number}`, before: totals(o) });
  return { ok: true };
}

/** Приёмка: приходы на склад по строкам, обновление цены сырья, по желанию — расход к оплате в финансах. */
export async function receivePurchaseOrder(ctx: AuthCtx, id: string, input: z.infer<typeof receiveSchema>) {
  assertAnyPerm(ctx, "purchasing.edit", "warehouse.edit");
  const o = await load(ctx, id);
  if (o.status !== "APPROVED" && o.status !== "SENT") throw conflict("Принять можно подтверждённую или отправленную заявку");
  const received = input.lines.filter(r => r.qtyMilli > 0);
  if (!received.length) throw badRequest("Укажите фактически принятый товар");
  if (new Set(input.lines.map(r => r.lineId)).size !== input.lines.length) throw badRequest("Строка приёмки повторяется");
  if (input.createExpense) {
    if (!input.accountId) throw badRequest("Выберите счёт для расхода", { fieldErrors: { accountId: ["Обязательное поле"] } });
    if (!can(ctx, "finance.edit") && !can(ctx, "finance.request")) throw forbidden("Нет прав на создание расходов в финансах");
  }
  const result = await db.$transaction(async (tx) => {
    // Lock the order before reading quantities so parallel receipts cannot consume the same remainder.
    const locked = await tx.purchaseOrder.updateMany({ where: { id, status: { in: ["APPROVED", "SENT"] } }, data: { updatedAt: new Date() } });
    if (!locked.count) throw conflict("Заявка больше недоступна для приёмки");
    const lines = new Map((await tx.purchaseOrderLine.findMany({ where: { orderId: id } })).map(l => [l.id, l]));
    for (const r of input.lines) {
      const l = lines.get(r.lineId);
      if (!l) throw badRequest("Строка не из этой заявки");
      if (r.qtyMilli > l.qtyMilli - l.receivedMilli) throw badRequest("Приёмка превышает оставшееся количество по заявке");
    }
    let amount = 0;
    for (const r of received) {
      const l = lines.get(r.lineId)!;
      l.receivedMilli += r.qtyMilli;
      amount += Math.round((r.qtyMilli * Number(l.priceKop)) / 1000);
      await tx.stockMovement.create({
        data: {
          legalEntityId: o.legalEntityId, warehouseId: o.warehouseId, itemId: l.itemId, type: "RECEIPT", qtyMilli: r.qtyMilli, unitCostKop: l.priceKop,
          date: parseDateOnly(input.date), batchCode: r.batchCode, expiryDate: r.expiryDate ? parseDateOnly(r.expiryDate) : null,
          purchaseOrderId: o.id, createdById: ctx.user.id, reason: `Приёмка по заявке №${o.number}`,
        },
      });
      await tx.purchaseOrderLine.update({ where: { id: l.id }, data: { receivedMilli: { increment: r.qtyMilli } } });
      await tx.stockItem.update({ where: { id: l.itemId }, data: { costKop: l.priceKop } });
    }
    const complete = isPurchaseReceiptComplete(lines.values());
    if (complete) await tx.purchaseOrder.update({ where: { id }, data: { status: "RECEIVED", receivedAt: new Date() } });
    if (input.createExpense && amount > 0) {
      const acc = await tx.account.findUnique({ where: { id: input.accountId! } });
      if (!acc || acc.isArchived || acc.legalEntityId !== o.legalEntityId || (acc.outletId !== null && acc.outletId !== o.warehouse.outletId)) throw badRequest("Выберите действующий счёт этой точки или общий счёт компании");
      const cat = await tx.financeCategory.findFirst({ where: { kind: "EXPENSE", name: { contains: "Сырь" } } });
      await tx.transaction.create({
        data: {
          legalEntityId: o.legalEntityId, outletId: o.warehouse.outletId, accountId: acc.id, kind: "EXPENSE", status: can(ctx, "finance.edit") ? "PLANNED" : "PENDING_APPROVAL",
          amountKop: BigInt(amount), date: parseDateOnly(input.date), description: `Оплата по заявке №${o.number}`, counterparty: o.supplier.name,
          supplierId: o.supplierId, categoryId: cat?.id ?? null, createdById: ctx.user.id,
        },
      });
    }
    return { amount, complete };
  });
  await audit(ctx, "purchase.received", "purchaseOrder", id, { summary: `Заявка №${o.number}: ${result.complete ? "полная" : "частичная"} приёмка на ${result.amount / 100} ₽` });
  return getPurchaseOrder(ctx, id);
}

/**
 * Рекомендации к закупке: потребность по плану производства на горизонт, минимальные остатки,
 * текущие остатки и уже заказанное. Только рекомендация — заявку создаёт и подтверждает человек.
 */
export async function purchaseRecommendations(ctx: AuthCtx, days = 7) {
  assertPerm(ctx, "purchasing.view");
  const point = await assignedOutlet(ctx);
  const from = parseDateOnly(todayMsk());
  const to = parseDateOnly(addDays(todayMsk(), days));
  const warehouseFilter = { isArchived: false, ...(point ? { outletId: point.id } : {}) };
  const entityFilter = { legalEntityId: { in: ctx.legalEntityIds } };
  const [warehouses, items, bal, tasks, openOrders] = await Promise.all([
    db.warehouse.findMany({ where: { ...warehouseFilter, ...entityFilter }, select: { id: true, name: true, legalEntityId: true, outletId: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.stockItem.findMany({ where: { isArchived: false, kind: { in: ["RAW", "PACKAGING"] } }, include: { supplier: { select: { id: true, name: true, status: true } } } }),
    computeBalances(ctx.legalEntityIds, undefined, point?.id),
    db.productionTask.findMany({
      where: { warehouse: warehouseFilter, ...entityFilter, status: { in: ["PLANNED", "IN_PROGRESS"] }, date: { gte: from, lte: to } },
      include: { recipe: { include: { ingredients: { include: { item: true } } } } },
    }),
    db.purchaseOrderLine.findMany({
      where: { order: { warehouse: warehouseFilter, ...entityFilter, status: "SENT", OR: [{ expectedDate: null }, { expectedDate: { lte: to } }] } },
      select: { itemId: true, qtyMilli: true, receivedMilli: true, order: { select: { warehouseId: true } } },
    }),
  ]);
  const stock = new Map(warehouses.map(w => [w.id, new Map<string, { onHandMilli: number; plannedUseMilli: number; onOrderMilli: number }>()]));
  const add = (warehouseId: string, itemId: string, column: "onHandMilli" | "plannedUseMilli" | "onOrderMilli", qty: number) => {
    const rows = stock.get(warehouseId);
    if (!rows) return;
    const r = rows.get(itemId) ?? { onHandMilli: 0, plannedUseMilli: 0, onOrderMilli: 0 };
    r[column] += qty;
    rows.set(itemId, r);
  };
  for (const b of bal) add(b.warehouseId, b.itemId, "onHandMilli", b.qtyMilli);
  for (const t of tasks) {
    const need = scaleIngredients(
      { yieldQty: t.recipe.yieldQty, ingredients: t.recipe.ingredients.map((i) => ({ itemId: i.itemId, name: i.item.name, unit: i.item.unit, qtyMilli: i.qtyMilli, role: i.role, unitCostKop: null })) },
      t.plannedQty,
    );
    for (const n of need) add(t.warehouseId, n.itemId, "plannedUseMilli", n.qtyMilli);
  }
  for (const l of openOrders) add(l.order.warehouseId, l.itemId, "onOrderMilli", Math.max(0, l.qtyMilli - l.receivedMilli));

  // If a minimum is set on a new item that has never been placed, suggest one warehouse, not a duplicate order at every point.
  const unplacedWarehouse = warehouses.find(w => !w.outletId) ?? warehouses[0];
  const placed = new Set([...stock.values()].flatMap(rows => [...rows.keys()]));
  const byItem = new Map(items.map(item => [item.id, item]));
  if (unplacedWarehouse) for (const item of items) {
    if (!placed.has(item.id) && (item.minQtyMilli ?? 0) > 0) add(unplacedWarehouse.id, item.id, "onHandMilli", 0);
  }
  return warehouses.flatMap(warehouse => [...stock.get(warehouse.id)!].flatMap(([itemId, quantities]) => {
    const item = byItem.get(itemId);
    if (!item) return [];
    const row = { ...quantities, minMilli: item.minQtyMilli };
    // Keep an existing deficit visible even when it is covered by a delivery that has not arrived.
    if (!purchaseNeed({ ...row, onOrderMilli: 0 })) return [];
    const supplier = item.supplier && item.supplier.status !== "ARCHIVED" ? { id: item.supplier.id, name: item.supplier.name } : null;
    return [{ warehouse: { id: warehouse.id, name: warehouse.name }, itemId, name: item.name, unit: item.unit, supplier, costKop: item.costKop === null ? null : Number(item.costKop), ...row, recommendMilli: purchaseNeed(row) }];
  })).sort((a, b) => a.warehouse.name.localeCompare(b.warehouse.name, "ru") || a.name.localeCompare(b.name, "ru"));
}
