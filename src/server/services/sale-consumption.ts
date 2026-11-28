import { db } from "../db";
import { assertAnyPerm, type AuthCtx } from "../auth/context";
import { serialize } from "./common";
import {
  costOfPlan, planConsumption, proportionalReturn,
  type ConsumptionLine, type ConsumptionModifier, type ConsumptionPlan, type ItemInfo, type Resolver, type TechCard,
} from "@/lib/calc/consumption";
import { parseDateOnly } from "@/lib/dates";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Списание сырья по техкарте при продаже (режим товара «по техкарте при продаже»).
 * Продажу не блокируем: остаток может уйти в минус, это видно предупреждением в складском отчёте.
 */

type Client = Prisma.TransactionClient | typeof db;

const MAX_FAMILY_DEPTH = 5;

type RecipeRow = Prisma.RecipeGetPayload<{ include: { ingredients: true } }>;

function toCard(r: RecipeRow): TechCard {
  return {
    yieldQty: r.yieldQty,
    lossBp: r.lossBp,
    packagingCostKop: r.packagingCostKop === null ? null : Number(r.packagingCostKop),
    directCostKop: r.directCostKop === null ? null : Number(r.directCostKop),
    ingredients: r.ingredients.map((i) => ({ itemId: i.itemId, qtyMilli: i.qtyMilli })),
  };
}

export interface SaleResolver extends Resolver {
  /** Действующая техкарта изделия; null — у изделия в режиме «по техкарте» нет действующей версии. */
  cardOfProduct(productId: string): TechCard | null;
}

/** Загрузить действующие техкарты изделий и всё, что нужно для развёртывания заготовок. */
export async function loadResolver(client: Client, productIds: string[], extraItemIds: string[] = []): Promise<SaleResolver> {
  const byProduct = new Map<string, TechCard>();
  const byFamily = new Map<string, TechCard>();
  const items = new Map<string, ItemInfo>();
  const latest = (rows: RecipeRow[]) => {
    const m = new Map<string, RecipeRow>();
    for (const r of rows) {
      const key = r.productId ?? r.familyId;
      const cur = m.get(key);
      if (!cur || r.version > cur.version) m.set(key, r);
    }
    return [...m.values()];
  };
  const recipes = productIds.length ? latest(await client.recipe.findMany({ where: { productId: { in: productIds }, status: "ACTIVE" }, include: { ingredients: true } })) : [];
  for (const r of recipes) if (r.productId) byProduct.set(r.productId, toCard(r));

  // Сырьё модификаторов (сироп, овсяное молоко) нужно знать так же, как состав техкарты: цена и развёртывание заготовок.
  let pending = new Set<string>([...recipes.flatMap((r) => r.ingredients.map((i) => i.itemId)), ...extraItemIds]);
  for (let depth = 0; depth <= MAX_FAMILY_DEPTH && pending.size; depth++) {
    const need = [...pending].filter((id) => !items.has(id));
    pending = new Set();
    if (!need.length) break;
    const rows = await client.stockItem.findMany({ where: { id: { in: need } }, select: { id: true, name: true, unit: true, costKop: true, semiRecipeFamilyId: true } });
    const families: string[] = [];
    for (const i of rows) {
      items.set(i.id, { id: i.id, name: i.name, unit: i.unit, costKop: i.costKop === null ? null : Number(i.costKop), semiRecipeFamilyId: i.semiRecipeFamilyId });
      if (i.semiRecipeFamilyId && !byFamily.has(i.semiRecipeFamilyId)) families.push(i.semiRecipeFamilyId);
    }
    if (!families.length) break;
    const fr = await client.recipe.findMany({ where: { familyId: { in: families }, status: "ACTIVE" }, include: { ingredients: true } });
    const best = new Map<string, RecipeRow>();
    for (const r of fr) {
      const cur = best.get(r.familyId);
      if (!cur || r.version > cur.version) best.set(r.familyId, r);
    }
    for (const [fam, r] of best) {
      byFamily.set(fam, toCard(r));
      for (const i of r.ingredients) pending.add(i.itemId);
    }
  }
  return {
    cardOfProduct: (id) => byProduct.get(id) ?? null,
    cardOfFamily: (id) => byFamily.get(id) ?? null,
    item: (id) => items.get(id),
  };
}

export interface LineInput {
  productId: string | null;
  qtyMilli: number;
  /** Подключаемые модификаторы кофе (молоко, сироп, размер). Пока кассой не заполняются. */
  modifiers?: ConsumptionModifier[];
}

export interface LinePlan {
  mode: "FINISHED_STOCK" | "TECH_CARD";
  /** TECH_CARD без действующей техкарты: сырьё не списано, в складском отчёте будет предупреждение. */
  noCard: boolean;
  plan: ConsumptionPlan | null;
  /** Себестоимость позиции на всё количество, копейки; null — не определена. */
  costKop: number | null;
  /** Учётные цены для записи в движения (по позиции склада). */
  unitCosts: Map<string, number | null>;
}

/** План списания по строкам чека (до записи в БД: себестоимость нужна и самой продаже). */
export async function planLines(client: Client, lines: LineInput[], modes: Map<string, "FINISHED_STOCK" | "TECH_CARD">): Promise<LinePlan[]> {
  const techIds = [...new Set(lines.filter((l) => l.productId && modes.get(l.productId) === "TECH_CARD").map((l) => l.productId!))];
  const extra = new Set<string>();
  for (const l of lines) {
    for (const m of l.modifiers ?? []) {
      for (const a of m.add ?? []) extra.add(a.itemId);
      for (const r of m.replace ?? []) extra.add(r.toItemId);
    }
  }
  const resolver = techIds.length ? await loadResolver(client, techIds, [...extra]) : null;
  return lines.map((l) => {
    const mode = l.productId ? modes.get(l.productId) ?? "FINISHED_STOCK" : "FINISHED_STOCK";
    if (mode !== "TECH_CARD" || !l.productId || !resolver) return { mode: "FINISHED_STOCK" as const, noCard: false, plan: null, costKop: null, unitCosts: new Map() };
    const card = resolver.cardOfProduct(l.productId);
    if (!card) return { mode: "TECH_CARD" as const, noCard: true, plan: null, costKop: null, unitCosts: new Map() };
    const plan = planConsumption(card, l.qtyMilli, resolver, l.modifiers);
    const c = costOfPlan(plan, resolver);
    return { mode: "TECH_CARD" as const, noCard: false, plan, costKop: c.costKop, unitCosts: c.unitCosts };
  });
}

/** Режимы списания товаров из уже загруженных карточек. */
export const modesOf = (products: { id: string; writeOffMode: "FINISHED_STOCK" | "TECH_CARD" }[]) => new Map(products.map((p) => [p.id, p.writeOffMode]));

/** Записать расход сырья по чеку. receiptLines — строки чека в порядке sort (индексы совпадают с plans). */
export async function postConsumption(
  tx: Prisma.TransactionClient,
  a: { legalEntityId: string; warehouseId: string; date: Date; receiptId: string; receiptNo: string; userId: string; prefix?: string; names: string[]; plans: LinePlan[] },
) {
  const lines = await tx.posReceiptLine.findMany({ where: { receiptId: a.receiptId }, orderBy: { sort: "asc" }, select: { id: true } });
  for (let i = 0; i < a.plans.length; i++) {
    const p = a.plans[i];
    if (!p.plan || !lines[i]) continue;
    for (const it of p.plan.items) {
      if (it.qtyMilli <= 0) continue;
      const unit = p.unitCosts.get(it.itemId) ?? null;
      await tx.stockMovement.create({
        data: {
          legalEntityId: a.legalEntityId, warehouseId: a.warehouseId, itemId: it.itemId, type: "SALE_CONSUMPTION", qtyMilli: it.qtyMilli,
          unitCostKop: unit === null ? null : BigInt(unit), date: a.date, reason: `${a.prefix ?? "Продажа"}, чек ${a.receiptNo}: ${a.names[i] ?? ""}`.trim(),
          posReceiptId: a.receiptId, posReceiptLineId: lines[i].id, createdById: a.userId,
        },
      });
    }
  }
}

export interface RefundLineInput {
  /** Строка исходного чека, по которой оформляется возврат. */
  origLineId: string;
  origQtyMilli: number;
  returnQtyMilli: number;
}

export interface RefundLinePlan {
  /** Сырьё, которое возвращается на склад; пусто — позиция продана не по техкарте. */
  items: (ConsumptionLine & { warehouseId: string; unitCostKop: number | null })[];
  /** Себестоимость возвращаемой части, копейки (null — позиция не по техкарте). */
  costKop: number | null;
}

/** Что вернуть на склад по строкам возврата — в той же доле и по ценам, что были при продаже. */
export async function planRefund(tx: Client, lines: RefundLineInput[]): Promise<RefundLinePlan[]> {
  const ids = lines.map((l) => l.origLineId);
  const [sold, returned] = ids.length
    ? await Promise.all([
        tx.stockMovement.findMany({ where: { posReceiptLineId: { in: ids }, type: "SALE_CONSUMPTION" } }),
        tx.stockMovement.findMany({ where: { type: "SALE_RETURN", posReceiptLine: { refundOfLineId: { in: ids } } }, include: { posReceiptLine: { select: { refundOfLineId: true, qtyMilli: true } } } }),
      ])
    : [[], []];
  return lines.map((l) => {
    const mv = sold.filter((m) => m.posReceiptLineId === l.origLineId);
    if (!mv.length) return { items: [], costKop: null };
    const back = returned.filter((m) => m.posReceiptLine?.refundOfLineId === l.origLineId);
    const doneQty = new Set<string>();
    let doneQtyMilli = 0;
    for (const m of back) {
      const k = m.posReceiptLineId!;
      if (!doneQty.has(k)) { doneQty.add(k); doneQtyMilli += m.posReceiptLine?.qtyMilli ?? 0; }
    }
    const part = proportionalReturn(
      mv.map((m) => ({ itemId: m.itemId, qtyMilli: m.qtyMilli })), l.origQtyMilli,
      back.map((m) => ({ itemId: m.itemId, qtyMilli: m.qtyMilli })), l.returnQtyMilli, doneQtyMilli,
    );
    const meta = new Map(mv.map((m) => [m.itemId, { warehouseId: m.warehouseId, unit: m.unitCostKop === null ? null : Number(m.unitCostKop) }]));
    const items = part.map((p) => ({ ...p, warehouseId: meta.get(p.itemId)!.warehouseId, unitCostKop: meta.get(p.itemId)!.unit }));
    const known = items.filter((i) => i.unitCostKop !== null);
    const costKop = known.length ? Math.round(known.reduce((a, i) => a + (i.qtyMilli * i.unitCostKop!) / 1000, 0)) : null;
    return { items, costKop };
  });
}

export async function postRefundConsumption(
  tx: Prisma.TransactionClient,
  a: { legalEntityId: string; date: Date; receiptId: string; receiptNo: string; userId: string; plans: RefundLinePlan[]; names: string[] },
) {
  const lines = await tx.posReceiptLine.findMany({ where: { receiptId: a.receiptId }, orderBy: { sort: "asc" }, select: { id: true } });
  for (let i = 0; i < a.plans.length; i++) {
    for (const it of a.plans[i].items) {
      await tx.stockMovement.create({
        data: {
          legalEntityId: a.legalEntityId, warehouseId: it.warehouseId, itemId: it.itemId, type: "SALE_RETURN", qtyMilli: it.qtyMilli,
          unitCostKop: it.unitCostKop === null ? null : BigInt(it.unitCostKop), date: a.date, reason: `Возврат покупателя, чек ${a.receiptNo}: ${a.names[i] ?? ""}`.trim(),
          posReceiptId: a.receiptId, posReceiptLineId: lines[i]?.id ?? null, createdById: a.userId,
        },
      });
    }
  }
}

// ───────────────────────── Сводки ─────────────────────────

export interface ConsumptionRow { itemId: string; name: string; unit: string; qtyMilli: number; costKop: number | null }

function summarize(rows: { itemId: string; type: string; qtyMilli: number; unitCostKop: bigint | null; item: { name: string; unit: string } }[]): ConsumptionRow[] {
  const m = new Map<string, ConsumptionRow>();
  for (const r of rows) {
    const sign = r.type === "SALE_RETURN" ? -1 : 1;
    const cur = m.get(r.itemId) ?? { itemId: r.itemId, name: r.item.name, unit: r.item.unit, qtyMilli: 0, costKop: null as number | null };
    cur.qtyMilli += sign * r.qtyMilli;
    if (r.unitCostKop !== null) cur.costKop = (cur.costKop ?? 0) + sign * (r.qtyMilli * Number(r.unitCostKop)) / 1000;
    m.set(r.itemId, cur);
  }
  return [...m.values()].map((r) => ({ ...r, costKop: r.costKop === null ? null : Math.round(r.costKop) })).filter((r) => r.qtyMilli !== 0).sort((a, b) => (b.costKop ?? 0) - (a.costKop ?? 0) || a.name.localeCompare(b.name, "ru"));
}

/** Расход сырья по продажам смены (за вычетом возвратов). */
export async function shiftConsumption(shiftId: string): Promise<ConsumptionRow[]> {
  const rows = await db.stockMovement.findMany({
    where: { type: { in: ["SALE_CONSUMPTION", "SALE_RETURN"] }, posReceipt: { shiftId } },
    select: { itemId: true, type: true, qtyMilli: true, unitCostKop: true, item: { select: { name: true, unit: true } } },
  });
  return summarize(rows);
}

/** Расход сырья по продажам за день: по складам точки или всем складам юрлица. */
export async function dayConsumption(ctx: AuthCtx, q: { date: string; outletId?: string | null }) {
  assertAnyPerm(ctx, "warehouse.view", "purchasing.view");
  const date = parseDateOnly(q.date);
  const rows = await db.stockMovement.findMany({
    where: {
      legalEntityId: { in: ctx.legalEntityIds }, type: { in: ["SALE_CONSUMPTION", "SALE_RETURN"] }, date,
      ...(q.outletId ? { warehouse: { outletId: q.outletId } } : {}),
    },
    select: { itemId: true, type: true, qtyMilli: true, unitCostKop: true, item: { select: { name: true, unit: true } } },
  });
  const items = summarize(rows);
  return serialize({ date: q.date, items, totalCostKop: items.reduce((a, r) => a + (r.costKop ?? 0), 0) });
}
