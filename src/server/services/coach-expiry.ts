import { db } from "../db";
import { batchLayers, salesVelocity } from "./stock-batches";
import { markdownSuggestions, planExpiry, type ExpiryItem, type ExpiryPlanItem, type MarkdownSuggestion, type PlanOptions } from "@/lib/calc/expiry";

export interface ExpirySettings {
  expiryHorizonDays: number;
  expiryCategoryDays: unknown;
  expiryBonusShareBp: number;
  expiryMinUnitKop: bigint;
  expiryMaxUnitKop: bigint;
}

export function planOptions(s: ExpirySettings, today: string): PlanOptions {
  const raw = (s.expiryCategoryDays as Record<string, number> | null) ?? null;
  return { today, horizonDays: s.expiryHorizonDays, categoryDays: raw, shareBp: s.expiryBonusShareBp, minUnitKop: Number(s.expiryMinUnitKop), maxUnitKop: Number(s.expiryMaxUnitKop) };
}

/** Склад точки (первый неархивный). Свой запрос, чтобы не зависеть от кассового модуля. */
export async function outletWarehouseId(outletId: string): Promise<string | null> {
  return (await db.warehouse.findFirst({ where: { outletId, isArchived: false }, orderBy: { createdAt: "asc" }, select: { id: true } }))?.id ?? null;
}

/** Продаваемые на кассе позиции склада точки с партиями, у которых есть срок годности. Себестоимость — по карточке позиции. */
export async function expiryItemsForOutlet(outletId: string, today: string): Promise<{ items: ExpiryItem[]; warehouseId: string | null }> {
  const warehouseId = await outletWarehouseId(outletId);
  if (!warehouseId) return { items: [], warehouseId: null };
  const stock = await db.stockItem.findMany({
    where: {
      isArchived: false, productId: { not: null },
      product: { isActive: true, priceKop: { not: null }, writeOffMode: "FINISHED_STOCK", OR: [{ outletIds: { isEmpty: true } }, { outletIds: { has: outletId } }] },
    },
    select: { id: true, name: true, unit: true, costKop: true, product: { select: { id: true, name: true, priceKop: true, manualCostKop: true, category: { select: { name: true } } } } },
  });
  if (!stock.length) return { items: [], warehouseId };
  const ids = stock.map((s) => s.id);
  const [layers, velocity] = await Promise.all([batchLayers(db, warehouseId, ids), salesVelocity(db, warehouseId, ids, today)]);
  const items: ExpiryItem[] = [];
  for (const s of stock) {
    const l = layers.get(s.id)?.layers ?? [];
    if (!l.some((x) => x.expiry)) continue;
    const cost = s.costKop != null ? Number(s.costKop) : s.product!.manualCostKop != null ? Number(s.product!.manualCostKop) : 0;
    items.push({
      itemId: s.id, productId: s.product!.id, name: s.name, unit: s.unit, product: s.product!.name, category: s.product!.category?.name ?? null, costKop: cost,
      priceKop: s.product!.priceKop == null ? null : Number(s.product!.priceKop), velocityPerDay: velocity.get(s.id) ?? 0, layers: l,
    });
  }
  return { items, warehouseId };
}

export interface OutletExpiry { items: ExpiryItem[]; plan: ExpiryPlanItem[]; markdown: MarkdownSuggestion[]; warehouseId: string | null }

export async function outletExpiry(s: ExpirySettings, outletId: string, today: string): Promise<OutletExpiry> {
  const { items, warehouseId } = await expiryItemsForOutlet(outletId, today);
  const o = planOptions(s, today);
  return { items, plan: planExpiry(items, o), markdown: markdownSuggestions(items, o), warehouseId };
}
