/** Расчёт строк акта списания: суммы и предупреждения о нехватке остатка. Чистые функции. */

export const WRITE_OFF_REASONS = ["SPOILAGE", "DEFECT", "EXPIRED", "STAFF_MEALS", "TASTING", "OTHER"] as const;
export type WriteOffReasonCode = (typeof WRITE_OFF_REASONS)[number];

export interface WriteOffLineInput {
  itemId: string;
  qtyMilli: number;
  unitCostKop: number;
}

export interface StockOnHand {
  itemId: string;
  qtyMilli: number;
}

export interface StockWarning {
  itemId: string;
  needMilli: number;
  haveMilli: number;
  shortMilli: number;
}

/** Сумма строки: цена за единицу × количество (тысячные доли), округление до копейки. */
export function lineAmountKop(qtyMilli: number, unitCostKop: number): number {
  if (qtyMilli <= 0 || unitCostKop < 0) return 0;
  return Math.round((unitCostKop * qtyMilli) / 1000);
}

export function actTotalKop(lines: WriteOffLineInput[]): number {
  return lines.reduce((s, l) => s + lineAmountKop(l.qtyMilli, l.unitCostKop), 0);
}

/** Позиции, которых не хватает на складе для проведения акта. */
export function insufficientStock(lines: WriteOffLineInput[], onHand: StockOnHand[]): StockWarning[] {
  const have = new Map(onHand.map((x) => [x.itemId, x.qtyMilli]));
  const need = new Map<string, number>();
  for (const l of lines) {
    if (l.qtyMilli <= 0) continue;
    need.set(l.itemId, (need.get(l.itemId) ?? 0) + l.qtyMilli);
  }
  const out: StockWarning[] = [];
  for (const [itemId, needMilli] of need) {
    const haveMilli = have.get(itemId) ?? 0;
    if (needMilli > haveMilli) out.push({ itemId, needMilli, haveMilli, shortMilli: needMilli - haveMilli });
  }
  return out;
}

/** Последняя закупочная / учётная цена, иначе 0. */
export function resolveUnitCostKop(itemCostKop: number | null | undefined, lastMovementCostKop: number | null | undefined): number {
  if (itemCostKop !== null && itemCostKop !== undefined && itemCostKop >= 0) return itemCostKop;
  if (lastMovementCostKop !== null && lastMovementCostKop !== undefined && lastMovementCostKop >= 0) return lastMovementCostKop;
  return 0;
}
