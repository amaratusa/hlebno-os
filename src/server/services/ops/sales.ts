import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { createHash } from "node:crypto";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertPerm, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, notFound } from "../../errors";
import { serialize } from "../common";
import { MAX_IMPORT_BYTES, readTable } from "../import";
import { abc, enoughForAbc, summarize, xyz, type SaleLite } from "@/lib/calc/sales";
import { parseSalesTable } from "@/lib/sales-import";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { saleSchema } from "@/lib/schemas-ops";
import type { z } from "zod";

async function outletOf(ctx: AuthCtx, id: string) {
  const o = await db.outlet.findUnique({ where: { id } });
  if (!o) throw notFound("Точка не найдена");
  await assertOutlet(ctx, o.id, o.legalEntityId);
  return o;
}

function range(q: { from?: string; to?: string }) {
  const to = q.to ?? todayMsk();
  const from = q.from ?? addDays(to, -29);
  return { from, to, gte: new Date(`${from}T00:00:00+03:00`), lt: new Date(`${addDays(to, 1)}T00:00:00+03:00`) };
}

export async function listSales(ctx: AuthCtx, q: { from?: string; to?: string; outletId?: string }) {
  assertPerm(ctx, "sales.view");
  const r = range(q);
  const point = await assignedOutlet(ctx);
  const outletId = point?.id ?? q.outletId;
  const rows = await db.sale.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, soldAt: { gte: r.gte, lt: r.lt }, outletId },
    include: { outlet: { select: { id: true, name: true } }, lines: true },
    orderBy: { soldAt: "desc" },
    take: 5000,
  });
  return serialize(rows);
}

/** Себестоимость позиций по товару: ручная или текущая из складской позиции готовой продукции. */
async function productCosts(ids: string[]) {
  if (!ids.length) return new Map<string, { cost: number | null; category: string | null }>();
  const ps = await db.product.findMany({ where: { id: { in: ids } }, include: { category: true, stockItem: true } });
  return new Map(ps.map((p) => [p.id, { cost: p.stockItem?.costKop != null ? Number(p.stockItem.costKop) : p.manualCostKop != null ? Number(p.manualCostKop) : null, category: p.category?.name ?? null }]));
}

export async function createSale(ctx: AuthCtx, input: z.infer<typeof saleSchema>) {
  assertPerm(ctx, "sales.edit");
  const o = await outletOf(ctx, input.outletId);
  const costs = await productCosts(input.lines.map((l) => l.productId).filter((x): x is string => !!x));
  const s = await db.sale.create({
    data: {
      legalEntityId: o.legalEntityId, outletId: o.id, receiptNo: input.receiptNo, soldAt: new Date(input.soldAt), totalKop: BigInt(input.totalKop),
      discountKop: BigInt(input.discountKop), paymentMethod: input.paymentMethod, isReturn: input.isReturn, source: "MANUAL", createdById: ctx.user.id,
      lines: {
        create: input.lines.map((l) => {
          const pc = l.productId ? costs.get(l.productId) : undefined;
          const unitCost = l.costKop ?? pc?.cost ?? null;
          return { productId: l.productId, name: l.name, category: l.category ?? pc?.category ?? null, qtyMilli: l.qtyMilli, amountKop: BigInt(l.amountKop), costKop: l.costKop !== null && l.costKop !== undefined ? BigInt(l.costKop) : unitCost === null ? null : BigInt(Math.round((unitCost * l.qtyMilli) / 1000)) };
        }),
      },
    },
    include: { lines: true },
  });
  await audit(ctx, "sale.created", "sale", s.id, { summary: `${o.name}: ${input.totalKop / 100} ₽`, after: s });
  return serialize(s);
}

export async function deleteSale(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "sales.edit");
  const s = await db.sale.findUnique({ where: { id }, include: { lines: true, posReceipt: { select: { id: true } } } });
  if (!s) throw notFound("Продажа не найдена");
  await assertOutlet(ctx, s.outletId, s.legalEntityId);
  if (s.source === "POS" || s.posReceipt) throw conflict("Кассовый чек нельзя удалить из журнала. Оформите возврат или отмену на кассе.");
  await db.sale.delete({ where: { id } });
  await audit(ctx, "sale.deleted", "sale", id, { summary: `${Number(s.totalKop) / 100} ₽`, before: s });
  return { ok: true };
}

/** Импорт отчёта кассы: предпросмотр (commit=false) или загрузка. Повторная загрузка того же чека пропускается. */
export async function importSales(ctx: AuthCtx, form: FormData) {
  assertPerm(ctx, "sales.edit");
  const file = form.get("file");
  const outletId = String(form.get("outletId") ?? "");
  const commit = form.get("commit") === "true";
  if (!(file instanceof File)) throw badRequest("Прикрепите файл CSV или XLSX");
  if (file.size > MAX_IMPORT_BYTES) throw badRequest("Файл больше 5 МБ");
  const o = await outletOf(ctx, outletId);
  const parsed = parseSalesTable(await readTable(file));
  const products = await db.product.findMany({ select: { id: true, name: true, sku: true } });
  const byName = new Map(products.map((p) => [p.name.toLowerCase().trim(), p.id]));
  const keyed = parsed.rows.map((r) => ({
    ...r,
    importKey: createHash("sha256").update(`${o.id}|${r.receiptNo ?? ""}|${r.soldAt}|${r.totalKop}|${r.isReturn}|${r.lines.map((l) => l.name).join(",")}`).digest("hex").slice(0, 40),
  }));
  const existing = new Set((await db.sale.findMany({ where: { importKey: { in: keyed.map((k) => k.importKey) } }, select: { importKey: true } })).map((s) => s.importKey));
  const fresh = keyed.filter((k) => !existing.has(k.importKey));
  const summary = { total: parsed.rows.length, duplicates: keyed.length - fresh.length, errors: parsed.errors, revenueKop: fresh.filter((r) => !r.isReturn).reduce((s, r) => s + r.totalKop, 0), matchedProducts: 0 };
  for (const r of fresh) for (const l of r.lines) if (byName.has(l.name.toLowerCase())) summary.matchedProducts++;
  if (!commit) return { ...summary, preview: fresh.slice(0, 50) };
  const costs = await productCosts([...new Set(fresh.flatMap((r) => r.lines.map((l) => byName.get(l.name.toLowerCase())).filter((x): x is string => !!x)))]);
  let created = 0;
  for (const r of fresh) {
    try {
      await db.sale.create({
        data: {
          legalEntityId: o.legalEntityId, outletId: o.id, receiptNo: r.receiptNo, soldAt: new Date(r.soldAt), totalKop: BigInt(r.totalKop), discountKop: BigInt(r.discountKop),
          paymentMethod: r.paymentMethod, isReturn: r.isReturn, source: "IMPORT", importKey: r.importKey, createdById: ctx.user.id,
          lines: {
            create: r.lines.map((l) => {
              const pid = byName.get(l.name.toLowerCase()) ?? null;
              const pc = pid ? costs.get(pid) : undefined;
              const cost = l.costKop ?? (pc?.cost != null ? Math.round((pc.cost * l.qtyMilli) / 1000) : null);
              return { productId: pid, name: l.name, category: l.category ?? pc?.category ?? null, qtyMilli: l.qtyMilli, amountKop: BigInt(l.amountKop), costKop: cost === null ? null : BigInt(cost) };
            }),
          },
        },
      });
      created++;
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e; // дубль при параллельной загрузке
    }
  }
  await audit(ctx, "sale.imported", "sale", null, { summary: `${o.name}: загружено чеков ${created} из файла ${file.name}` });
  return { ...summary, created };
}

/**
 * Предоплаты по заказам за период отдельно от выручки: принято, возвращено, зачтено при выдаче,
 * а также сколько авансов лежит в кассе по невыданным заказам сейчас.
 */
export async function prepaymentSummary(legalEntityIds: string[], r: { gte: Date; lt: Date }, outletId?: string) {
  const [pays, held] = await Promise.all([
    db.orderPayment.findMany({
      where: { createdAt: { gte: r.gte, lt: r.lt }, order: { legalEntityId: { in: legalEntityIds } }, receipt: { status: { not: "CANCELLED" } }, ...(outletId ? { outletId } : {}) },
      select: { kind: true, amountKop: true, cashKop: true, cardKop: true, offsetKop: true },
    }),
    db.order.findMany({
      where: { deliverySimulation: false, legalEntityId: { in: legalEntityIds }, prepaidKop: { gt: 0 }, settledAt: null, status: { not: "CANCELLED" }, ...(outletId ? { outletId } : {}) },
      select: { prepaidKop: true },
    }),
  ]);
  const t = { receivedKop: 0, receivedCashKop: 0, receivedCardKop: 0, refundedKop: 0, offsetKop: 0, count: 0, heldKop: held.reduce((a, o) => a + Number(o.prepaidKop), 0), heldOrders: held.length };
  for (const p of pays) {
    if (p.kind === "PREPAYMENT") { t.count++; t.receivedKop += Number(p.amountKop); t.receivedCashKop += Number(p.cashKop); t.receivedCardKop += Number(p.cardKop); }
    else if (p.kind === "REFUND") t.refundedKop += Number(p.amountKop);
    else t.offsetKop += Number(p.offsetKop);
  }
  return t;
}

/** Сводная аналитика продаж за период: выручка, средний чек, разрезы, ABC/XYZ при достаточном объёме. */
export async function salesAnalytics(ctx: AuthCtx, q: { from?: string; to?: string; outletId?: string }) {
  assertPerm(ctx, "sales.view");
  const r = range(q);
  const point = await assignedOutlet(ctx);
  const outletId = point?.id ?? q.outletId;
  const [rows, outlets, prepayments] = await Promise.all([
    db.sale.findMany({
      where: { legalEntityId: { in: ctx.legalEntityIds }, soldAt: { gte: r.gte, lt: r.lt }, outletId },
      include: { lines: true },
    }),
    db.outlet.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, id: point?.id }, select: { id: true, name: true } }),
    prepaymentSummary(ctx.legalEntityIds, r, outletId),
  ]);
  const lite: SaleLite[] = rows.map((s) => ({
    outletId: s.outletId, soldAt: s.soldAt.toISOString(), totalKop: Number(s.totalKop), discountKop: Number(s.discountKop), paymentMethod: s.paymentMethod, isReturn: s.isReturn,
    lines: s.lines.map((l) => ({ productId: l.productId, name: l.name, category: l.category, qtyMilli: l.qtyMilli, amountKop: Number(l.amountKop), costKop: l.costKop === null ? null : Number(l.costKop) })),
  }));
  const sum = summarize(lite);
  const days = Math.round((parseDateOnly(r.to).getTime() - parseDateOnly(r.from).getTime()) / 86400_000) + 1;
  let abcxyz: { key: string; name: string; amountKop: number; abc: string; xyz: string | null }[] | null = null;
  if (enoughForAbc(sum.checks, days)) {
    const classes = abc(sum.byProduct.map((p) => ({ key: p.key, amountKop: p.amountKop })));
    const weeks = Math.floor(days / 7);
    const series = new Map<string, number[]>();
    for (const s of lite) {
      if (s.isReturn) continue;
      const w = Math.floor((new Date(s.soldAt).getTime() - r.gte.getTime()) / (7 * 86400_000));
      if (w >= weeks) continue;
      for (const l of s.lines) {
        const key = l.productId ?? `name:${l.name}`;
        const arr = series.get(key) ?? Array.from({ length: weeks }, () => 0);
        arr[w] += l.qtyMilli;
        series.set(key, arr);
      }
    }
    abcxyz = sum.byProduct.filter((p) => p.amountKop > 0).map((p) => ({ key: p.key, name: p.name, amountKop: p.amountKop, abc: classes.get(p.key) ?? "C", xyz: xyz(series.get(p.key) ?? []) }));
  }
  const names = new Map(outlets.map((o) => [o.id, o.name]));
  return { period: { from: r.from, to: r.to, days }, ...sum, prepayments, byOutlet: sum.byOutlet.map((o) => ({ ...o, name: names.get(o.id) ?? "—" })), abcxyz, hasData: rows.length > 0 };
}
