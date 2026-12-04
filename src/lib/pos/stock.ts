/** Остаток готовой продукции на витрине точки: подпись на плитке кассы и порог «мало». */

export const DEFAULT_LOW_PIECE_MILLI = 3000; // 3 шт, как в подсказке «заканчивается»
export const DEFAULT_LOW_WEIGHT_MILLI = 500; // 0,5 кг

export interface PosTileStock {
  onHandMilli: number;
  unit: string;
  minQtyMilli: number | null;
  isWeighted: boolean;
}

export type StockTone = "ok" | "low" | "out";

export function defaultLowMilli(isWeighted: boolean): number {
  return isWeighted ? DEFAULT_LOW_WEIGHT_MILLI : DEFAULT_LOW_PIECE_MILLI;
}

/** Порог «мало»: из карточки номенклатуры (minQtyMilli) или 3 шт / 0,5 кг. */
export function lowThresholdMilli(s: Pick<PosTileStock, "minQtyMilli" | "isWeighted">): number {
  return s.minQtyMilli != null && s.minQtyMilli > 0 ? s.minQtyMilli : defaultLowMilli(s.isWeighted);
}

export function stockTone(s: Pick<PosTileStock, "onHandMilli" | "minQtyMilli" | "isWeighted">): StockTone {
  if (s.onHandMilli <= 0) return "out";
  return s.onHandMilli <= lowThresholdMilli(s) ? "low" : "ok";
}

/** «12 шт», «3,4 кг», при нуле и ниже — «нет». */
export function stockLabel(s: Pick<PosTileStock, "onHandMilli" | "unit" | "isWeighted">): string {
  if (s.onHandMilli <= 0) return "нет";
  const n = s.onHandMilli / 1000;
  const weighted = s.isWeighted || s.unit === "кг";
  const unit = weighted ? "кг" : s.unit || "шт";
  const text = n.toLocaleString("ru-RU", { maximumFractionDigits: weighted ? 2 : 2, minimumFractionDigits: 0 });
  return `${text} ${unit}`;
}

export interface OutletStockRow {
  productId: string;
  onHandMilli: number;
  unit: string;
  minQtyMilli: number | null;
  isWeighted: boolean;
}

export interface ProductWithStock {
  id: string;
  stock?: { onHandMilli: number; unit: string; minQtyMilli: number | null } | null;
}

/** Подставить остатки с сервера (по всем готовым изделиям точки). Нет в ответе — нет метки. */
export function mergeOutletStock<T extends ProductWithStock>(products: T[], rows: OutletStockRow[]): T[] {
  const byId = new Map(rows.map((r) => [r.productId, r]));
  return products.map((p) => {
    const r = byId.get(p.id);
    if (!r) return { ...p, stock: null };
    return { ...p, stock: { onHandMilli: r.onHandMilli, unit: r.unit, minQtyMilli: r.minQtyMilli } };
  });
}

/** Локально сдвинуть остаток (продажа — отрицательное qtyMilli, возврат — положительное). */
export function applyStockDeltas<T extends ProductWithStock>(products: T[], deltas: { productId: string; qtyMilli: number }[]): T[] {
  if (!deltas.length) return products;
  const add = new Map<string, number>();
  for (const d of deltas) add.set(d.productId, (add.get(d.productId) ?? 0) + d.qtyMilli);
  return products.map((p) => {
    const q = add.get(p.id);
    if (q == null || !p.stock) return p;
    return { ...p, stock: { ...p.stock, onHandMilli: p.stock.onHandMilli + q } };
  });
}

export function canShowExactStock(state: { online: boolean; currentOutlet: string | null; verifiedOutlet: string | null; queued: number }) {
  return state.online && state.currentOutlet !== null && state.currentOutlet === state.verifiedOutlet && state.queued === 0;
}
