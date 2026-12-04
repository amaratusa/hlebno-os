import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertAnyPerm, assertEntity, can, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, forbidden, notFound } from "../../errors";
import { serialize } from "../common";
import { computeBalances } from "./stock";
import { createFefoMovements } from "../stock-batches";
import { parseDateOnly, todayMsk } from "@/lib/dates";
import { movementSign } from "@/lib/calc/stock";
import { actTotalKop, insufficientStock, lineAmountKop, resolveUnitCostKop } from "@/lib/calc/writeoff";
import { POS_FIN_SOURCE, writeOffHash } from "@/lib/calc/pos-finance";
import { WRITE_OFF_REASON_LABELS, formatQty } from "@/lib/labels";
import type { writeOffActSchema, writeOffActPatchSchema, writeOffShowcaseSchema } from "@/lib/schemas-ops";
import type { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";
import type { TableDoc } from "../../export";
import { formatDate } from "@/lib/dates";

const actInclude = {
  warehouse: { select: { id: true, name: true, outletId: true } },
  outlet: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  postedBy: { select: { id: true, name: true } },
  cancelledBy: { select: { id: true, name: true } },
  lines: { include: { item: { select: { id: true, name: true, unit: true, kind: true, costKop: true, sku: true } } }, orderBy: { sort: "asc" } },
} satisfies Prisma.WriteOffActInclude;

function canCreate(ctx: AuthCtx) {
  return can(ctx, "warehouse.writeoff") || can(ctx, "warehouse.edit");
}
function canApprove(ctx: AuthCtx) {
  return can(ctx, "warehouse.writeoff.approve");
}
function assertCreate(ctx: AuthCtx) {
  assertAnyPerm(ctx, "warehouse.writeoff", "warehouse.edit");
}

async function sellerOutletIds(ctx: AuthCtx): Promise<string[] | null> {
  const point = await assignedOutlet(ctx);
  if (point) return [point.id];
  // Продавец без права просмотра склада видит и создаёт акты только по своей точке.
  if (can(ctx, "warehouse.view") || can(ctx, "warehouse.edit") || can(ctx, "warehouse.writeoff.approve")) return null;
  const emp = await db.employee.findFirst({ where: { userId: ctx.user.id, status: "ACTIVE" }, select: { outletId: true } });
  if (emp?.outletId) return [emp.outletId];
  return null;
}

async function warehouseOf(ctx: AuthCtx, id: string) {
  const w = await db.warehouse.findUnique({ where: { id } });
  if (!w) throw notFound("Склад не найден");
  assertEntity(ctx, w.legalEntityId);
  if (w.isArchived) throw badRequest("Склад в архиве");
  const allowed = await sellerOutletIds(ctx);
  if (allowed && (!w.outletId || !allowed.includes(w.outletId))) throw forbidden("Можно списывать только со склада своей точки");
  return w;
}

async function unitCostFor(itemId: string): Promise<number> {
  const item = await db.stockItem.findUnique({ where: { id: itemId }, select: { costKop: true } });
  if (!item) throw notFound("Позиция не найдена");
  if (item.costKop !== null) return Number(item.costKop);
  const last = await db.stockMovement.findFirst({
    where: { itemId, unitCostKop: { not: null } },
    orderBy: { date: "desc" },
    select: { unitCostKop: true },
  });
  return resolveUnitCostKop(item.costKop !== null ? Number(item.costKop) : null, last?.unitCostKop !== null && last?.unitCostKop !== undefined ? Number(last.unitCostKop) : null);
}

function linesData(lines: { itemId: string; qtyMilli: number; unitCostKop: number; comment?: string | null; unit: string }[]) {
  return lines.map((l, i) => ({
    itemId: l.itemId,
    qtyMilli: l.qtyMilli,
    unit: l.unit,
    unitCostKop: BigInt(l.unitCostKop),
    amountKop: BigInt(lineAmountKop(l.qtyMilli, l.unitCostKop)),
    comment: l.comment ?? null,
    sort: i,
  }));
}

async function hydrateLines(raw: { itemId: string; qtyMilli: number; unitCostKop?: number; comment?: string | null }[]) {
  const ids = [...new Set(raw.map((l) => l.itemId))];
  const items = await db.stockItem.findMany({ where: { id: { in: ids } } });
  const map = new Map(items.map((i) => [i.id, i]));
  const out: { itemId: string; qtyMilli: number; unitCostKop: number; comment: string | null; unit: string; name: string }[] = [];
  for (const l of raw) {
    const item = map.get(l.itemId);
    if (!item) throw badRequest("Позиция не найдена");
    if (item.isArchived) throw badRequest(`«${item.name}» в архиве`);
    const cost = l.unitCostKop !== undefined ? l.unitCostKop : await unitCostFor(item.id);
    out.push({ itemId: item.id, qtyMilli: l.qtyMilli, unitCostKop: cost, comment: l.comment ?? null, unit: item.unit, name: item.name });
  }
  return out;
}

async function warningsFor(legalEntityId: string, warehouseId: string, lines: { itemId: string; qtyMilli: number; unitCostKop: number }[]) {
  const bal = await computeBalances([legalEntityId], warehouseId);
  const onHandList = bal.filter((b) => b.warehouseId === warehouseId).map((b) => ({ itemId: b.itemId, qtyMilli: b.qtyMilli }));
  const warns = insufficientStock(lines, onHandList);
  const names = new Map((await db.stockItem.findMany({ where: { id: { in: warns.map((w) => w.itemId) } }, select: { id: true, name: true, unit: true } })).map((i) => [i.id, i]));
  return warns.map((w) => {
    const it = names.get(w.itemId);
    return { ...w, name: it?.name ?? w.itemId, unit: it?.unit ?? "", haveLabel: formatQty(w.haveMilli, it?.unit), needLabel: formatQty(w.needMilli, it?.unit) };
  });
}

async function nextNumber(legalEntityId: string, tx: Prisma.TransactionClient | typeof db = db) {
  const last = await tx.writeOffAct.findFirst({ where: { legalEntityId }, orderBy: { number: "desc" }, select: { number: true } });
  return (last?.number ?? 0) + 1;
}

export async function listWriteOffActs(ctx: AuthCtx, q: URLSearchParams) {
  assertAnyPerm(ctx, "warehouse.view", "warehouse.writeoff", "warehouse.edit");
  const where: Prisma.WriteOffActWhereInput = { legalEntityId: { in: ctx.legalEntityIds } };
  const allowed = await sellerOutletIds(ctx);
  if (allowed) where.outletId = { in: allowed };
  if (q.get("warehouseId")) where.warehouseId = q.get("warehouseId")!;
  if (q.get("status")) where.status = q.get("status") as never;
  if (q.get("reason")) where.reason = q.get("reason") as never;
  const rows = await db.writeOffAct.findMany({
    where,
    include: { warehouse: { select: { id: true, name: true } }, outlet: { select: { id: true, name: true } }, createdBy: { select: { id: true, name: true } }, _count: { select: { lines: true } } },
    orderBy: [{ date: "desc" }, { number: "desc" }],
    take: 500,
  });
  return serialize(rows);
}

export async function getWriteOffAct(ctx: AuthCtx, id: string) {
  assertAnyPerm(ctx, "warehouse.view", "warehouse.writeoff", "warehouse.edit");
  const act = await db.writeOffAct.findUnique({ where: { id }, include: actInclude });
  if (!act) throw notFound("Акт списания не найден");
  await assertOutlet(ctx, act.outletId, act.legalEntityId);
  const allowed = await sellerOutletIds(ctx);
  if (allowed && (!act.outletId || !allowed.includes(act.outletId))) throw forbidden();
  const warns = act.status === "DRAFT" ? await warningsFor(act.legalEntityId, act.warehouseId, act.lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qtyMilli, unitCostKop: Number(l.unitCostKop) }))) : [];
  return { ...serialize(act), warnings: warns, canPost: canApprove(ctx), canEdit: canCreate(ctx) && act.status === "DRAFT" };
}

export async function createWriteOffAct(ctx: AuthCtx, input: z.infer<typeof writeOffActSchema>) {
  assertCreate(ctx);
  const w = await warehouseOf(ctx, input.warehouseId);
  const lines = await hydrateLines(input.lines);
  const total = actTotalKop(lines);
  const warns = await warningsFor(w.legalEntityId, w.id, lines);
  const act = await db.$transaction(async (tx) => {
    const number = await nextNumber(w.legalEntityId, tx);
    return tx.writeOffAct.create({
      data: {
        legalEntityId: w.legalEntityId,
        number,
        date: parseDateOnly(input.date),
        warehouseId: w.id,
        outletId: w.outletId,
        reason: input.reason,
        comment: input.comment ?? null,
        totalCostKop: BigInt(total),
        createdById: ctx.user.id,
        lines: { create: linesData(lines) },
      },
      include: actInclude,
    });
  });
  await audit(ctx, "writeoff.created", "writeOffAct", act.id, { summary: `Акт списания №${act.number}: ${WRITE_OFF_REASON_LABELS[act.reason]}, ${lines.length} поз.` });
  return { ...serialize(act), warnings: warns, canPost: canApprove(ctx), canEdit: true };
}

export async function updateWriteOffAct(ctx: AuthCtx, id: string, input: z.infer<typeof writeOffActPatchSchema>) {
  assertCreate(ctx);
  const before = await db.writeOffAct.findUnique({ where: { id }, include: { lines: true } });
  if (!before) throw notFound("Акт списания не найден");
  await assertOutlet(ctx, before.outletId, before.legalEntityId);
  if (before.status !== "DRAFT") throw conflict("Изменить можно только черновик");
  const allowed = await sellerOutletIds(ctx);
  if (allowed && (!before.outletId || !allowed.includes(before.outletId))) throw forbidden();
  const warehouseId = input.warehouseId ?? before.warehouseId;
  const w = await warehouseOf(ctx, warehouseId);
  const rawLines = input.lines ?? before.lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qtyMilli, unitCostKop: Number(l.unitCostKop), comment: l.comment }));
  const lines = await hydrateLines(rawLines);
  const total = actTotalKop(lines);
  const act = await db.$transaction(async (tx) => {
    await tx.writeOffActLine.deleteMany({ where: { actId: id } });
    return tx.writeOffAct.update({
      where: { id },
      data: {
        date: input.date ? parseDateOnly(input.date) : undefined,
        warehouseId: w.id,
        outletId: w.outletId,
        reason: input.reason ?? undefined,
        comment: input.comment !== undefined ? input.comment : undefined,
        totalCostKop: BigInt(total),
        lines: { create: linesData(lines) },
      },
      include: actInclude,
    });
  });
  const warns = await warningsFor(w.legalEntityId, w.id, lines);
  await audit(ctx, "writeoff.updated", "writeOffAct", id, { summary: `Акт списания №${act.number}` });
  return { ...serialize(act), warnings: warns, canPost: canApprove(ctx), canEdit: true };
}

async function ensureWriteOffCategory() {
  return db.financeCategory.upsert({
    where: { name_kind: { name: "Списания", kind: "EXPENSE" } },
    update: {},
    create: { name: "Списания", kind: "EXPENSE", group: "OTHER_EXPENSE", isSystem: true },
  });
}

async function ensureInventoryAccount(legalEntityId: string) {
  const existing = await db.account.findFirst({ where: { legalEntityId, name: "Товарные запасы", type: "OTHER", isArchived: false } });
  if (existing) return existing;
  return db.account.create({
    data: { legalEntityId, name: "Товарные запасы", type: "OTHER", openingBalanceKop: BigInt(0), openingDate: parseDateOnly("2000-01-01") },
  });
}

async function postFinance(tx: Prisma.TransactionClient, act: { id: string; number: number; legalEntityId: string; outletId: string | null; date: Date; totalCostKop: bigint; reason: keyof typeof WRITE_OFF_REASON_LABELS }, userId: string, accountId: string, categoryId: string) {
  if (act.totalCostKop <= 0) return null;
  const hash = writeOffHash(act.id);
  const found = await tx.transaction.findFirst({ where: { importHash: hash } });
  if (found) {
    if (found.status === "CANCELLED") {
      return tx.transaction.update({
        where: { id: found.id },
        data: { status: "COMPLETED", amountKop: act.totalCostKop, date: act.date, accountId, categoryId, outletId: act.outletId, description: `Списание ТМЦ, акт №${act.number} (${WRITE_OFF_REASON_LABELS[act.reason]})`, nonCash: true, source: POS_FIN_SOURCE.WRITE_OFF, sourceId: act.id },
      });
    }
    return found;
  }
  return tx.transaction.create({
    data: {
      legalEntityId: act.legalEntityId,
      accountId,
      outletId: act.outletId,
      categoryId,
      kind: "EXPENSE",
      status: "COMPLETED",
      amountKop: act.totalCostKop,
      date: act.date,
      description: `Списание ТМЦ, акт №${act.number} (${WRITE_OFF_REASON_LABELS[act.reason]})`,
      importHash: hash,
      source: POS_FIN_SOURCE.WRITE_OFF,
      sourceId: act.id,
      nonCash: true,
      createdById: userId,
      approvedById: userId,
      approvedAt: new Date(),
    },
  });
}

export async function postWriteOffAct(ctx: AuthCtx, id: string) {
  if (!canApprove(ctx)) throw forbidden("Проводить акт списания может управляющий точкой, собственник или генеральный директор");
  const act = await db.writeOffAct.findUnique({ where: { id }, include: { lines: { include: { item: true } } } });
  if (!act) throw notFound("Акт списания не найден");
  await assertOutlet(ctx, act.outletId, act.legalEntityId);
  if (act.status !== "DRAFT") throw conflict("Акт уже проведён или отменён");
  if (!act.lines.length) throw badRequest("В акте нет позиций");
  const warns = await warningsFor(act.legalEntityId, act.warehouseId, act.lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qtyMilli, unitCostKop: Number(l.unitCostKop) })));
  if (warns.length) {
    const list = warns.map((w) => `«${w.name}»: нужно ${w.needLabel}, на складе ${w.haveLabel}`).join("; ");
    throw badRequest(`Недостаточно остатка: ${list}`);
  }
  const category = await ensureWriteOffCategory();
  const account = await ensureInventoryAccount(act.legalEntityId);
  const posted = await db.$transaction(async (tx) => {
    const upd = await tx.writeOffAct.updateMany({ where: { id, status: "DRAFT" }, data: { status: "POSTED", postedAt: new Date(), postedById: ctx.user.id } });
    if (upd.count === 0) throw conflict("Акт уже проведён или отменён");
    const fresh = await tx.writeOffAct.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    // Повторно проверяем остатки внутри транзакции.
    for (const l of fresh.lines) {
      const have = await onHandInTx(tx, act.legalEntityId, act.warehouseId, l.itemId);
      if (l.qtyMilli > have) throw badRequest(`Недостаточно остатка по позиции`);
    }
    for (const l of fresh.lines) {
      // Списание идёт по FEFO: сначала партии с ближайшим сроком годности.
      await createFefoMovements(tx, {
        legalEntityId: act.legalEntityId,
        warehouseId: act.warehouseId,
        itemId: l.itemId,
        type: "WRITE_OFF",
        unitCostKop: l.unitCostKop,
        date: act.date,
        reason: `Акт списания №${act.number}: ${WRITE_OFF_REASON_LABELS[act.reason]}`,
        writeOffActId: act.id,
        createdById: ctx.user.id,
      }, l.qtyMilli);
    }
    const fin = await postFinance(tx, { ...fresh, reason: act.reason }, ctx.user.id, account.id, category.id);
    if (fin) await tx.writeOffAct.update({ where: { id }, data: { financeTxId: fin.id } });
    return tx.writeOffAct.findUniqueOrThrow({ where: { id }, include: actInclude });
  });
  await audit(ctx, "writeoff.posted", "writeOffAct", id, { summary: `Проведён акт списания №${act.number} на ${Number(act.totalCostKop) / 100} ₽` });
  return { ...serialize(posted), warnings: [], canPost: false, canEdit: false };
}

async function onHandInTx(tx: Prisma.TransactionClient, legalEntityId: string, warehouseId: string, itemId: string) {
  const [out, incoming] = await Promise.all([
    tx.stockMovement.groupBy({ by: ["type"], where: { legalEntityId, warehouseId, itemId }, _sum: { qtyMilli: true } }),
    tx.stockMovement.groupBy({ by: ["toWarehouseId"], where: { legalEntityId, toWarehouseId: warehouseId, itemId, type: "TRANSFER" }, _sum: { qtyMilli: true } }),
  ]);
  let qty = 0;
  for (const g of out) {
    const q = g._sum.qtyMilli ?? 0;
    qty += movementSign(g.type) * q;
  }
  for (const g of incoming) qty += g._sum.qtyMilli ?? 0;
  return qty;
}

export async function cancelWriteOffAct(ctx: AuthCtx, id: string, reason?: string | null) {
  if (!canApprove(ctx)) throw forbidden("Отменить проведённый акт может управляющий точкой, собственник или генеральный директор");
  const act = await db.writeOffAct.findUnique({ where: { id }, include: { lines: true } });
  if (!act) throw notFound("Акт списания не найден");
  await assertOutlet(ctx, act.outletId, act.legalEntityId);
  if (act.status !== "POSTED") throw conflict("Отменить можно только проведённый акт");
  const cancelled = await db.$transaction(async (tx) => {
    const upd = await tx.writeOffAct.updateMany({ where: { id, status: "POSTED" }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: ctx.user.id, cancelReason: reason ?? null } });
    if (upd.count === 0) throw conflict("Акт уже отменён");
    for (const l of act.lines) {
      await tx.stockMovement.create({
        data: {
          legalEntityId: act.legalEntityId,
          warehouseId: act.warehouseId,
          itemId: l.itemId,
          type: "ADJUSTMENT",
          qtyMilli: l.qtyMilli,
          unitCostKop: l.unitCostKop,
          date: act.date,
          reason: `Отмена акта списания №${act.number}`,
          writeOffActId: act.id,
          createdById: ctx.user.id,
        },
      });
    }
    if (act.financeTxId) {
      await tx.transaction.updateMany({ where: { id: act.financeTxId, status: { not: "CANCELLED" } }, data: { status: "CANCELLED" } });
    }
    return tx.writeOffAct.findUniqueOrThrow({ where: { id }, include: actInclude });
  });
  await audit(ctx, "writeoff.cancelled", "writeOffAct", id, { summary: `Отменён акт списания №${act.number}${reason ? `: ${reason}` : ""}` });
  return { ...serialize(cancelled), warnings: [], canPost: false, canEdit: false };
}

export async function deleteWriteOffAct(ctx: AuthCtx, id: string) {
  assertCreate(ctx);
  const act = await db.writeOffAct.findUnique({ where: { id } });
  if (!act) throw notFound("Акт списания не найден");
  await assertOutlet(ctx, act.outletId, act.legalEntityId);
  if (act.status !== "DRAFT") throw conflict("Удалить можно только черновик");
  const allowed = await sellerOutletIds(ctx);
  if (allowed && (!act.outletId || !allowed.includes(act.outletId))) throw forbidden();
  await db.writeOffAct.delete({ where: { id } });
  await audit(ctx, "writeoff.deleted", "writeOffAct", id, { summary: `Удалён черновик акта списания №${act.number}` });
  return { ok: true };
}

/** Готовая продукция с остатком на витрине (складе точки). */
export async function showcaseStock(ctx: AuthCtx, warehouseId?: string, outletId?: string) {
  assertAnyPerm(ctx, "warehouse.view", "warehouse.writeoff", "warehouse.edit", "pos.use");
  let w;
  if (warehouseId) w = await warehouseOf(ctx, warehouseId);
  else if (outletId) {
    const outlet = await db.outlet.findUnique({ where: { id: outletId } });
    if (!outlet) throw notFound("Точка не найдена");
    assertEntity(ctx, outlet.legalEntityId);
    const found = await db.warehouse.findFirst({ where: { outletId, isArchived: false, legalEntityId: { in: ctx.legalEntityIds } }, orderBy: { createdAt: "asc" } });
    if (!found) throw badRequest("У точки нет склада");
    w = await warehouseOf(ctx, found.id);
  } else throw badRequest("Укажите склад или точку");
  const items = await db.stockItem.findMany({ where: { isArchived: false, kind: "FINISHED" }, include: { product: { select: { id: true, name: true } } }, orderBy: { name: "asc" } });
  const bal = await computeBalances([w.legalEntityId], w.id);
  const qty = new Map(bal.filter((b) => b.warehouseId === w.id).map((b) => [b.itemId, b.qtyMilli]));
  const rows = [];
  for (const i of items) {
    const on = qty.get(i.id) ?? 0;
    if (on <= 0) continue;
    const cost = await unitCostFor(i.id);
    rows.push({
      itemId: i.id,
      name: i.name,
      unit: i.unit,
      qtyMilli: on,
      unitCostKop: cost,
      amountKop: lineAmountKop(on, cost),
      productId: i.productId,
    });
  }
  return { warehouse: serialize(w), items: rows, totalCostKop: rows.reduce((s, r) => s + r.amountKop, 0) };
}

export async function createFromShowcase(ctx: AuthCtx, input: z.infer<typeof writeOffShowcaseSchema>) {
  assertAnyPerm(ctx, "warehouse.writeoff", "warehouse.edit", "pos.use");
  const data = await showcaseStock(ctx, input.warehouseId, input.outletId);
  if (!data.items.length) throw badRequest("На витрине нет остатков готовой продукции для списания");
  return createWriteOffAct(ctx, {
    warehouseId: data.warehouse.id as string,
    date: input.date ?? todayMsk(),
    reason: input.reason,
    comment: input.comment ?? "Остаток витрины на конец дня",
    lines: data.items.map((i) => ({ itemId: i.itemId, qtyMilli: i.qtyMilli, unitCostKop: i.unitCostKop, comment: null })),
  });
}

export function writeOffExportDoc(act: Awaited<ReturnType<typeof serialize>> & { lines: { item: { name: string; sku?: string | null; unit: string }; qtyMilli: number; unitCostKop: number; amountKop: number; comment?: string | null }[]; warehouse: { name: string }; outlet?: { name: string } | null; createdBy?: { name: string } | null; postedBy?: { name: string } | null; reason: keyof typeof WRITE_OFF_REASON_LABELS; number: number; date: string; comment?: string | null; cancelReason?: string | null; legalEntity?: { name?: string } }, entityName: string): TableDoc {
  return {
    title: `Акт списания товарно-материальных ценностей №${act.number}`,
    subtitle: `${entityName} · ${act.warehouse.name}${act.outlet ? ` · ${act.outlet.name}` : ""} · ${formatDate(act.date)} · ${WRITE_OFF_REASON_LABELS[act.reason]}`,
    columns: [
      { key: "n", header: "№", type: "number", width: 6 },
      { key: "name", header: "Наименование", width: 36 },
      { key: "sku", header: "Артикул", width: 14 },
      { key: "unit", header: "Ед.", width: 8 },
      { key: "qty", header: "Количество", type: "number", width: 12 },
      { key: "price", header: "Цена, ₽", type: "money", width: 14 },
      { key: "sum", header: "Сумма, ₽", type: "money", width: 14 },
      { key: "comment", header: "Примечание", width: 20 },
    ],
    rows: act.lines.map((l, i) => ({
      n: i + 1,
      name: l.item.name,
      sku: l.item.sku ?? "",
      unit: l.item.unit,
      qty: l.qtyMilli / 1000,
      price: l.unitCostKop,
      sum: l.amountKop,
      comment: l.comment ?? "",
    })),
    totals: { n: null, name: "Итого", sku: "", unit: "", qty: act.lines.reduce((s, l) => s + l.qtyMilli / 1000, 0), price: null, sum: act.lines.reduce((s, l) => s + l.amountKop, 0), comment: "" },
    notes: [
      act.comment ? `Комментарий: ${act.comment}` : "",
      act.createdBy ? `Составил: ${act.createdBy.name}` : "",
      act.postedBy ? `Утвердил: ${act.postedBy.name}` : "Не проведён",
      act.cancelReason ? `Отмена: ${act.cancelReason}` : "",
    ].filter(Boolean),
  };
}

export async function writeOffPrintData(ctx: AuthCtx, id: string) {
  const act = await getWriteOffAct(ctx, id);
  const entity = await db.legalEntity.findUnique({ where: { id: (await db.writeOffAct.findUniqueOrThrow({ where: { id } })).legalEntityId } });
  return { act, entity: entity ? serialize(entity) : null, doc: writeOffExportDoc(act as never, entity?.name ?? "Организация") };
}

