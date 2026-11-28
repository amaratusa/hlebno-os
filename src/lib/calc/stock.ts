/** Складские расчёты: остатки по движениям, средневзвешенная себестоимость, потребность в закупке. */

export type MovementKind = "RECEIPT" | "ISSUE" | "TRANSFER" | "WRITE_OFF" | "ADJUSTMENT" | "PRODUCTION_IN" | "PRODUCTION_OUT" | "SALE_CONSUMPTION" | "SALE_RETURN";

export interface MovementLite {
  type: MovementKind;
  warehouseId: string;
  toWarehouseId: string | null;
  itemId: string;
  qtyMilli: number;
}

/** Знак движения для остатка склада-источника: +1 приход, −1 расход (перемещение считается отдельно). */
export function movementSign(type: MovementKind): 1 | -1 {
  return type === "RECEIPT" || type === "PRODUCTION_IN" || type === "ADJUSTMENT" || type === "SALE_RETURN" ? 1 : -1;
}

/** Влияние движения на остаток склада. */
export function movementDelta(m: MovementLite, warehouseId: string): number {
  switch (m.type) {
    case "RECEIPT":
    case "PRODUCTION_IN":
    case "SALE_RETURN":
      return m.warehouseId === warehouseId ? m.qtyMilli : 0;
    case "ISSUE":
    case "WRITE_OFF":
    case "PRODUCTION_OUT":
    case "SALE_CONSUMPTION":
      return m.warehouseId === warehouseId ? -m.qtyMilli : 0;
    case "ADJUSTMENT":
      return m.warehouseId === warehouseId ? m.qtyMilli : 0;
    case "TRANSFER":
      return (m.warehouseId === warehouseId ? -m.qtyMilli : 0) + (m.toWarehouseId === warehouseId ? m.qtyMilli : 0);
  }
}

/** Остатки: ключ `${warehouseId}:${itemId}` → количество. */
export function balances(movements: MovementLite[]): Map<string, number> {
  const out = new Map<string, number>();
  const add = (w: string, i: string, q: number) => out.set(`${w}:${i}`, (out.get(`${w}:${i}`) ?? 0) + q);
  for (const m of movements) {
    add(m.warehouseId, m.itemId, movementDelta(m, m.warehouseId));
    if (m.type === "TRANSFER" && m.toWarehouseId) add(m.toWarehouseId, m.itemId, m.qtyMilli);
  }
  return out;
}

/** Средневзвешенная цена прихода: Σ(кол-во × цена) / Σ кол-во, копейки за единицу. */
export function weightedCost(receipts: { qtyMilli: number; unitCostKop: number | null }[]): number | null {
  let q = 0;
  let sum = 0;
  for (const r of receipts) {
    if (r.unitCostKop === null || r.qtyMilli <= 0) continue;
    q += r.qtyMilli;
    sum += r.qtyMilli * r.unitCostKop;
  }
  return q > 0 ? Math.round(sum / q) : null;
}

/**
 * Рекомендация к закупке: потребность (план производства) + минимальный остаток − текущий остаток − уже заказано.
 * Отрицательные значения обнуляются. Это рекомендация, а не автоматическая заявка (ТЗ §12).
 */
export function purchaseNeed(p: { onHandMilli: number; minMilli: number | null; plannedUseMilli: number; onOrderMilli: number }): number {
  return Math.max(0, p.plannedUseMilli + (p.minMilli ?? 0) - p.onHandMilli - p.onOrderMilli);
}
