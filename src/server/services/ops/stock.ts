import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertAnyPerm, assertPerm, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, notFound } from "../../errors";
import { serialize, toDb } from "../common";
import type { ResourceDef } from "../resource";
import { movementSchema, stockItemSchema, stocktakeCountSchema, stocktakeCreateSchema, warehouseSchema } from "@/lib/schemas-ops";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { movementSign } from "@/lib/calc/stock";
import type { z } from "zod";

export const warehouseDef: ResourceDef = {
  key: "warehouses", model: "warehouse", label: "Склад", titleField: "name", schema: warehouseSchema,
  view: ["warehouse.view", "purchasing.view", "production.view"], edit: "warehouse.edit", entityScoped: true,
  include: { outlet: { select: { id: true, name: true } } }, orderBy: { name: "asc" },
  beforeDelete: async (_ctx, row) => {
    const n = await db.stockMovement.count({ where: { OR: [{ warehouseId: row.id as string }, { toWarehouseId: row.id as string }] } });
    if (n) throw conflict("По складу есть движения — его можно только архивировать");
  },
};

export const stockItemDef: ResourceDef = {
  key: "stock-items", model: "stockItem", label: "Номенклатура", titleField: "name", schema: stockItemSchema,
  view: ["warehouse.view", "purchasing.view", "recipes.view", "production.view"], edit: "warehouse.edit",
  include: { supplier: { select: { id: true, name: true } }, product: { select: { id: true, name: true } } }, orderBy: { name: "asc" },
  beforeDelete: async (_ctx, row) => {
    const id = row.id as string;
    const [m, r] = await Promise.all([db.stockMovement.count({ where: { itemId: id } }), db.recipeIngredient.count({ where: { itemId: id } })]);
    if (m || r) throw conflict("Позиция используется в движениях или техкартах — её можно только архивировать");
  },
};

type Bal = { warehouseId: string; itemId: string; qtyMilli: number };

/** Остатки по складам: агрегирование движений в БД. */
export async function computeBalances(legalEntityIds: string[], warehouseId?: string, outletId?: string): Promise<Bal[]> {
  const where = { legalEntityId: { in: legalEntityIds } };
  const ids = outletId ? (await db.warehouse.findMany({ where: { outletId, ...where }, select: { id: true } })).map(w => w.id) : null;
  const [out, inTransfers] = await Promise.all([
    db.stockMovement.groupBy({ by: ["warehouseId", "itemId", "type"], where: { ...where, ...(warehouseId ? { warehouseId } : {}) }, _sum: { qtyMilli: true } }),
    db.stockMovement.groupBy({ by: ["toWarehouseId", "itemId"], where: { ...where, type: "TRANSFER", ...(warehouseId ? { toWarehouseId: warehouseId } : {}) }, _sum: { qtyMilli: true } }),
  ]);
  const map = new Map<string, Bal>();
  const add = (w: string, i: string, q: number) => {
    const k = `${w}:${i}`;
    const cur = map.get(k) ?? { warehouseId: w, itemId: i, qtyMilli: 0 };
    cur.qtyMilli += q;
    map.set(k, cur);
  };
  for (const g of out) {
    const q = g._sum.qtyMilli ?? 0;
    const sign = movementSign(g.type);
    add(g.warehouseId, g.itemId, sign * q);
  }
  for (const g of inTransfers) if (g.toWarehouseId) add(g.toWarehouseId, g.itemId, g._sum.qtyMilli ?? 0);
  return [...map.values()].filter((b) => !ids || ids.includes(b.warehouseId));
}

export async function stockOverview(ctx: AuthCtx) {
  assertAnyPerm(ctx, "warehouse.view", "purchasing.view");
  const outletId = (await assignedOutlet(ctx))?.id;
  const [items, warehouses, bal, expiring] = await Promise.all([
    db.stockItem.findMany({ where: { isArchived: false }, orderBy: { name: "asc" }, include: { supplier: { select: { id: true, name: true } } } }),
    db.warehouse.findMany({ where: { outletId, legalEntityId: { in: ctx.legalEntityIds } }, orderBy: { name: "asc" } }),
    computeBalances(ctx.legalEntityIds, undefined, outletId),
    expiringBatches(ctx, 7),
  ]);
  const byItem = new Map<string, { total: number; perWarehouse: Record<string, number> }>();
  for (const b of bal) {
    const cur = byItem.get(b.itemId) ?? { total: 0, perWarehouse: {} };
    cur.total += b.qtyMilli;
    cur.perWarehouse[b.warehouseId] = b.qtyMilli;
    byItem.set(b.itemId, cur);
  }
  const whName = new Map(warehouses.map((w) => [w.id, w.name]));
  // Предупреждения: отрицательные остатки (продажи по техкарте идут и при нулевом остатке) и изделия по техкарте без действующей техкарты.
  const itemById = new Map(items.map((i) => [i.id, i]));
  const negative = bal
    .filter((b) => b.qtyMilli < 0 && itemById.has(b.itemId))
    .map((b) => ({ itemId: b.itemId, name: itemById.get(b.itemId)!.name, unit: itemById.get(b.itemId)!.unit, warehouseId: b.warehouseId, warehouse: whName.get(b.warehouseId) ?? "", qtyMilli: b.qtyMilli }))
    .sort((a, b) => a.qtyMilli - b.qtyMilli);
  const techProducts = await db.product.findMany({ where: { writeOffMode: "TECH_CARD", isActive: true }, select: { id: true, name: true } });
  const withCard = new Set((await db.recipe.findMany({ where: { status: "ACTIVE", productId: { in: techProducts.map((p) => p.id) } }, select: { productId: true } })).map((r) => r.productId));
  const missingCards = techProducts.filter((p) => !withCard.has(p.id));
  const rows = items.map((i) => {
    const b = byItem.get(i.id) ?? { total: 0, perWarehouse: {} };
    const cost = i.costKop === null ? null : Number(i.costKop);
    return {
      ...serialize(i),
      onHandMilli: b.total,
      perWarehouse: b.perWarehouse,
      valueKop: cost === null ? null : Math.round((b.total * cost) / 1000),
      belowMin: i.minQtyMilli !== null && b.total < i.minQtyMilli,
      negative: Object.values(b.perWarehouse).some((q) => q < 0),
    };
  });
  return { items: rows, warehouses: serialize(warehouses), expiring, warnings: { negative, missingCards } };
}

/** Партии с истекающим сроком годности (по приходам с указанной датой). */
export async function expiringBatches(ctx: AuthCtx, days: number) {
  const until = parseDateOnly(addDays(todayMsk(), days));
  const rows = await db.stockMovement.findMany({
    where: { warehouse: ctx.user.role === "OUTLET_MANAGER" ? { outletId: (await assignedOutlet(ctx))!.id } : undefined, legalEntityId: { in: ctx.legalEntityIds }, type: { in: ["RECEIPT", "PRODUCTION_IN"] }, expiryDate: { not: null, lte: until } },
    include: { item: { select: { id: true, name: true, unit: true } }, warehouse: { select: { id: true, name: true } } },
    orderBy: { expiryDate: "asc" },
    take: 100,
  });
  return serialize(rows);
}

export async function listMovements(ctx: AuthCtx, q: URLSearchParams) {
  assertAnyPerm(ctx, "warehouse.view", "purchasing.view");
  const point = await assignedOutlet(ctx);
  const where: Record<string, unknown> = { legalEntityId: { in: ctx.legalEntityIds }, ...(point ? { OR: [{ warehouse: { outletId: point.id } }, { toWarehouse: { outletId: point.id } }] } : {}) };
  if (q.get("itemId")) where.itemId = q.get("itemId");
  if (q.get("warehouseId")) where.AND = [{ OR: [{ warehouseId: q.get("warehouseId") }, { toWarehouseId: q.get("warehouseId") }] }];
  if (q.get("type")) where.type = q.get("type");
  const rows = await db.stockMovement.findMany({
    where,
    include: {
      item: { select: { id: true, name: true, unit: true } },
      warehouse: { select: { id: true, name: true } },
      toWarehouse: { select: { id: true, name: true } },
      posReceipt: { select: { id: true, number: true, type: true, shift: { select: { number: true } } } },
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: Math.min(Number(q.get("limit") ?? 500) || 500, 2000),
  });
  return serialize(rows);
}

async function warehouseOf(ctx: AuthCtx, id: string) {
  const w = await db.warehouse.findUnique({ where: { id } });
  if (!w) throw notFound("Склад не найден");
  await assertOutlet(ctx, w.outletId, w.legalEntityId);
  if (w.isArchived) throw badRequest("Склад в архиве");
  return w;
}

export async function onHand(legalEntityIds: string[], warehouseId: string, itemId: string) {
  const b = await computeBalances(legalEntityIds, warehouseId);
  return b.find((x) => x.itemId === itemId && x.warehouseId === warehouseId)?.qtyMilli ?? 0;
}

export async function createMovement(ctx: AuthCtx, input: z.infer<typeof movementSchema>) {
  assertPerm(ctx, "warehouse.edit");
  const w = await warehouseOf(ctx, input.warehouseId);
  if (input.toWarehouseId) {
    const t = await warehouseOf(ctx, input.toWarehouseId);
    if (t.legalEntityId !== w.legalEntityId) throw badRequest("Перемещение между юрлицами оформляется как расход и приход");
  }
  const item = await db.stockItem.findUnique({ where: { id: input.itemId } });
  if (!item) throw notFound("Позиция не найдена");
  // Расход не может увести остаток в минус.
  if (["ISSUE", "TRANSFER", "WRITE_OFF"].includes(input.type) || (input.type === "ADJUSTMENT" && input.qtyMilli < 0)) {
    const have = await onHand(ctx.legalEntityIds, w.id, item.id);
    const need = Math.abs(input.qtyMilli);
    if (need > have) throw badRequest(`Недостаточно на складе: остаток ${have / 1000} ${item.unit}`, { fieldErrors: { qtyMilli: ["Больше остатка"] } });
  }
  const m = await db.$transaction(async (tx) => {
    const created = await tx.stockMovement.create({ data: { ...toDb(input), legalEntityId: w.legalEntityId, createdById: ctx.user.id } });
    if (input.type === "RECEIPT" && input.unitCostKop !== null && input.unitCostKop !== undefined) {
      await tx.stockItem.update({ where: { id: item.id }, data: { costKop: BigInt(input.unitCostKop) } });
    }
    return created;
  });
  await audit(ctx, "stock.movement", "stockMovement", m.id, { summary: `${input.type}: ${item.name} ${input.qtyMilli / 1000} ${item.unit}`, after: m });
  return serialize(m);
}

export async function deleteMovement(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "warehouse.edit");
  const m = await db.stockMovement.findUnique({ where: { id }, include: { item: true } });
  if (!m) throw notFound("Движение не найдено");
  await warehouseOf(ctx, m.warehouseId);
  if (m.toWarehouseId) await warehouseOf(ctx, m.toWarehouseId);
  if (m.purchaseOrderId || m.productionTaskId || m.stocktakeId || m.writeOffActId || m.posReceiptId) throw conflict("Движение создано документом (заявкой, выпуском, инвентаризацией, актом списания или чеком кассы) — отмените документ");
  // Отмена прихода не должна уводить остаток в минус.
  if (m.type === "RECEIPT" || (m.type === "ADJUSTMENT" && m.qtyMilli > 0)) {
    const have = await onHand(ctx.legalEntityIds, m.warehouseId, m.itemId);
    if (have < m.qtyMilli) throw conflict("Товар с этого прихода уже израсходован — оформите корректировку");
  }
  await db.stockMovement.delete({ where: { id } });
  await audit(ctx, "stock.movement.deleted", "stockMovement", id, { summary: `${m.type}: ${m.item.name}`, before: m });
  return { ok: true };
}

/** История цен закупки позиции (приходы с ценой). */
export async function priceHistory(ctx: AuthCtx, itemId: string) {
  assertAnyPerm(ctx, "warehouse.view", "purchasing.view", "recipes.view");
  const rows = await db.stockMovement.findMany({
    where: { warehouse: ctx.user.role === "OUTLET_MANAGER" ? { outletId: (await assignedOutlet(ctx))!.id } : undefined, itemId, type: "RECEIPT", unitCostKop: { not: null }, legalEntityId: { in: ctx.legalEntityIds } },
    include: { purchaseOrder: { select: { id: true, number: true, supplier: { select: { name: true } } } } },
    orderBy: { date: "desc" },
    take: 200,
  });
  return serialize(rows);
}

// ── Инвентаризация ──
export async function listStocktakes(ctx: AuthCtx) {
  assertPerm(ctx, "warehouse.view");
  const rows = await db.stocktake.findMany({
    where: { warehouse: ctx.user.role === "OUTLET_MANAGER" ? { outletId: (await assignedOutlet(ctx))!.id } : undefined, legalEntityId: { in: ctx.legalEntityIds } },
    include: { warehouse: { select: { id: true, name: true } }, _count: { select: { lines: true } } },
    orderBy: { date: "desc" },
  });
  return serialize(rows);
}

export async function createStocktake(ctx: AuthCtx, input: z.infer<typeof stocktakeCreateSchema>) {
  assertPerm(ctx, "warehouse.edit");
  const w = await warehouseOf(ctx, input.warehouseId);
  const bal = await computeBalances([w.legalEntityId], w.id);
  const items = await db.stockItem.findMany({ where: { isArchived: false }, select: { id: true } });
  const qty = new Map(bal.filter((b) => b.warehouseId === w.id).map((b) => [b.itemId, b.qtyMilli]));
  const st = await db.stocktake.create({
    data: {
      legalEntityId: w.legalEntityId, warehouseId: w.id, date: parseDateOnly(input.date), comment: input.comment, createdById: ctx.user.id,
      lines: { create: items.map((i) => ({ itemId: i.id, expectedMilli: qty.get(i.id) ?? 0 })) },
    },
  });
  await audit(ctx, "stocktake.created", "stocktake", st.id, { summary: `Инвентаризация ${w.name} ${input.date}` });
  return serialize(st);
}

export async function getStocktake(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "warehouse.view");
  const st = await db.stocktake.findUnique({
    where: { id },
    include: { warehouse: true, lines: { include: { item: { select: { id: true, name: true, unit: true, kind: true } } }, orderBy: { item: { name: "asc" } } } },
  });
  if (!st) throw notFound("Инвентаризация не найдена");
  await warehouseOf(ctx, st.warehouseId);
  return serialize(st);
}

export async function saveStocktakeCounts(ctx: AuthCtx, id: string, input: z.infer<typeof stocktakeCountSchema>) {
  assertPerm(ctx, "warehouse.edit");
  const st = await db.stocktake.findUnique({ where: { id } });
  if (!st) throw notFound("Инвентаризация не найдена");
  await warehouseOf(ctx, st.warehouseId);
  if (st.status !== "DRAFT") throw conflict("Инвентаризация уже проведена");
  await db.$transaction(input.lines.map((l) => db.stocktakeLine.updateMany({ where: { stocktakeId: id, itemId: l.itemId }, data: { actualMilli: l.actualMilli } })));
  return { ok: true };
}

/** Провести инвентаризацию: расхождения оформляются корректировками. */
export async function postStocktake(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "warehouse.edit");
  const st = await db.stocktake.findUnique({ where: { id }, include: { lines: true } });
  if (!st) throw notFound("Инвентаризация не найдена");
  await warehouseOf(ctx, st.warehouseId);
  // Повторная проверка статуса внутри транзакции защищает от двойного проведения.
  const res = await db.$transaction(async (tx) => {
    const upd = await tx.stocktake.updateMany({ where: { id, status: "DRAFT" }, data: { status: "POSTED", postedAt: new Date() } });
    if (upd.count === 0) throw conflict("Инвентаризация уже проведена");
    let n = 0;
    for (const l of st.lines) {
      if (l.actualMilli === null) continue;
      const delta = l.actualMilli - l.expectedMilli;
      if (delta === 0) continue;
      await tx.stockMovement.create({
        data: { legalEntityId: st.legalEntityId, warehouseId: st.warehouseId, itemId: l.itemId, type: "ADJUSTMENT", qtyMilli: delta, date: st.date, reason: "Инвентаризация", stocktakeId: st.id, createdById: ctx.user.id },
      });
      n++;
    }
    return n;
  });
  await audit(ctx, "stocktake.posted", "stocktake", id, { summary: `Проведена, корректировок: ${res}` });
  return { ok: true, adjustments: res };
}

export async function deleteStocktake(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "warehouse.edit");
  const st = await db.stocktake.findUnique({ where: { id } });
  if (!st) throw notFound("Инвентаризация не найдена");
  await warehouseOf(ctx, st.warehouseId);
  if (st.status !== "DRAFT") throw conflict("Проведённую инвентаризацию удалить нельзя");
  await db.stocktake.delete({ where: { id } });
  await audit(ctx, "stocktake.deleted", "stocktake", id, {});
  return { ok: true };
}
