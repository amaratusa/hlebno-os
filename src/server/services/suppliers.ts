import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, can, type AuthCtx } from "../auth/context";
import { notFound } from "../errors";
import { asInput, diff, serialize, toDb } from "./common";
import { itemFigures } from "@/lib/calc/budget";
import { parseDateOnly, todayMsk } from "@/lib/dates";
import { toKop } from "@/lib/money";
import { supplierContactSchema, supplierPriceSchema, supplierSchema } from "@/lib/schemas";
import type { z } from "zod";

export async function listSuppliers(ctx: AuthCtx) {
  assertPerm(ctx, "suppliers.view");
  const rows = await db.supplier.findMany({
    include: { contacts: true, _count: { select: { prices: true, budgetItems: true, transactions: true } } },
    orderBy: { name: "asc" },
  });
  return serialize(rows);
}

export async function getSupplier(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "suppliers.view");
  const s = await db.supplier.findUnique({
    where: { id },
    include: { contacts: { orderBy: { createdAt: "asc" } }, prices: { orderBy: [{ itemName: "asc" }, { validFrom: "desc" }] } },
  });
  if (!s) throw notFound("Поставщик не найден");
  const attachments = await db.attachment.findMany({ where: { entityType: "supplier", entityId: id }, orderBy: { createdAt: "desc" } });
  // История закупок и задолженность видны только при доступе к финансам/открытию.
  let purchases: unknown[] = [];
  let debtKop: number | null = null;
  const showOpening = can(ctx, "opening.view");
  const showFinance = can(ctx, "finance.view");
  if (showOpening || showFinance) {
    debtKop = 0;
    if (showOpening) {
      const items = await db.budgetItem.findMany({
        where: { supplierId: id, project: { legalEntityId: { in: ctx.legalEntityIds } } },
        include: { payments: true, project: { select: { id: true, name: true } }, category: { select: { name: true } } },
      });
      for (const i of items) {
        const f = itemFigures({
          id: i.id, name: i.name, categoryId: i.categoryId, categoryName: i.category.name, plannedKop: toKop(i.plannedKop),
          actualCostKop: i.actualCostKop === null ? null : toKop(i.actualCostKop), status: i.status,
          payments: i.payments.map((p) => ({ amountKop: toKop(p.amountKop), confirmed: p.confirmed })),
        });
        // Задолженность по смете — только если сумма подтверждена документом (фактическая стоимость).
        if (i.actualCostKop !== null) debtKop += f.remaining;
        purchases.push({ source: "opening", id: i.id, date: i.createdAt.toISOString().slice(0, 10), title: i.name, project: i.project, amountKop: f.fact || f.planned, paidKop: f.paid, status: f.paymentStatus });
      }
    }
    if (showFinance) {
      const txs = await db.transaction.findMany({ where: { supplierId: id, legalEntityId: { in: ctx.legalEntityIds } }, orderBy: { date: "desc" } });
      for (const t of txs) {
        if (t.kind === "EXPENSE" && (t.status === "PLANNED" || t.status === "PENDING_APPROVAL") && t.recurrence === "NONE") debtKop += toKop(t.amountKop);
        purchases.push({ source: "finance", id: t.id, date: t.date.toISOString().slice(0, 10), title: t.description, amountKop: toKop(t.amountKop), status: t.status });
      }
    }
    purchases = (purchases as { date: string }[]).sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  return { supplier: serialize(s), attachments: serialize(attachments), purchases, debtKop };
}

export async function createSupplier(ctx: AuthCtx, input: z.infer<typeof supplierSchema>) {
  assertPerm(ctx, "suppliers.edit");
  const s = await db.supplier.create({ data: toDb(input) });
  await audit(ctx, "supplier.created", "supplier", s.id, { summary: s.name, after: s });
  return serialize(s);
}

const S_KEYS = Object.keys(supplierSchema.shape);
export async function updateSupplier(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "suppliers.edit");
  const before = await db.supplier.findUnique({ where: { id } });
  if (!before) throw notFound("Поставщик не найден");
  const input = supplierSchema.parse({ ...asInput(before, S_KEYS), ...patch });
  const after = await db.supplier.update({ where: { id }, data: toDb(input) });
  await audit(ctx, "supplier.updated", "supplier", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}

export async function deleteSupplier(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "suppliers.edit");
  const before = await db.supplier.findUnique({ where: { id } });
  if (!before) throw notFound("Поставщик не найден");
  await db.supplier.delete({ where: { id } });
  await audit(ctx, "supplier.deleted", "supplier", id, { summary: before.name, before });
  return { ok: true };
}

export async function addContact(ctx: AuthCtx, supplierId: string, input: z.infer<typeof supplierContactSchema>) {
  assertPerm(ctx, "suppliers.edit");
  if (!(await db.supplier.findUnique({ where: { id: supplierId } }))) throw notFound();
  const c = await db.supplierContact.create({ data: { ...input, supplierId } });
  await audit(ctx, "supplier_contact.created", "supplier", supplierId, { summary: c.name, after: c });
  return serialize(c);
}

export async function deleteContact(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "suppliers.edit");
  const c = await db.supplierContact.findUnique({ where: { id } });
  if (!c) throw notFound();
  await db.supplierContact.delete({ where: { id } });
  await audit(ctx, "supplier_contact.deleted", "supplier", c.supplierId, { summary: c.name, before: c });
  return { ok: true };
}

export async function addPrice(ctx: AuthCtx, supplierId: string, input: z.infer<typeof supplierPriceSchema>) {
  assertPerm(ctx, "suppliers.edit");
  if (!(await db.supplier.findUnique({ where: { id: supplierId } }))) throw notFound();
  const p = await db.supplierPrice.create({ data: { ...toDb(input), supplierId } });
  await audit(ctx, "supplier_price.created", "supplier", supplierId, { summary: `${p.itemName}`, after: p });
  return serialize(p);
}

export async function deletePrice(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "suppliers.edit");
  const p = await db.supplierPrice.findUnique({ where: { id } });
  if (!p) throw notFound();
  await db.supplierPrice.delete({ where: { id } });
  await audit(ctx, "supplier_price.deleted", "supplier", p.supplierId, { summary: p.itemName, before: p });
  return { ok: true };
}

export function normalizeItemName(s: string) {
  return s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

/** Сравнение цен: последняя цена каждого поставщика по каждой позиции (одинаковая единица измерения). */
export async function comparePrices(ctx: AuthCtx) {
  assertPerm(ctx, "suppliers.view");
  const prices = await db.supplierPrice.findMany({ where: { validFrom: { lte: parseDateOnly(todayMsk()) }, supplier: { status: { not: "ARCHIVED" } } }, include: { supplier: { select: { id: true, name: true } } }, orderBy: [{ validFrom: "desc" }, { createdAt: "desc" }, { id: "desc" }] });
  const groups = new Map<string, { itemName: string; unit: string; offers: { supplierId: string; supplierName: string; priceKop: number; validFrom: string }[] }>();
  for (const p of prices) {
    const key = normalizeItemName(p.itemName) + "|" + normalizeItemName(p.unit);
    const g = groups.get(key) ?? { itemName: p.itemName, unit: p.unit, offers: [] };
    if (!g.offers.some((o) => o.supplierId === p.supplierId)) {
      g.offers.push({ supplierId: p.supplierId, supplierName: p.supplier.name, priceKop: toKop(p.priceKop), validFrom: p.validFrom.toISOString().slice(0, 10) });
    }
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => {
      const sorted = [...g.offers].sort((a, b) => a.priceKop - b.priceKop);
      return { ...g, offers: sorted, bestKop: sorted[0]?.priceKop ?? null, spreadKop: sorted.length > 1 ? sorted[sorted.length - 1].priceKop - sorted[0].priceKop : 0 };
    })
    .sort((a, b) => a.itemName.localeCompare(b.itemName, "ru"));
}
