/**
 * Калькулятор технологической карты (ТЗ §11). Количества — тысячные доли единицы сырья
 * (для кг это граммы), стоимость сырья — копейки за единицу (кг, л, шт).
 */
export interface IngredientInput {
  itemId: string;
  name: string;
  unit: string;
  qtyMilli: number;
  role: "FLOUR" | "WATER" | "STARTER" | "OTHER";
  /** Цена за единицу сырья; null — цена не задана. */
  unitCostKop: number | null;
}

export interface RecipeInput {
  yieldQty: number;
  lossBp: number | null;
  packagingCostKop: number | null;
  directCostKop: number | null;
  targetMarginBp: number | null;
  ingredients: IngredientInput[];
}

export interface IngredientCost extends IngredientInput {
  costKop: number | null;
  /** Пекарский процент, б.п. (100% = 10000); null, если в рецептуре нет муки. */
  bakersBp: number | null;
}

export interface RecipeCost {
  ingredients: IngredientCost[];
  flourMilli: number;
  /** Гидратация, б.п.: вода / мука. */
  hydrationBp: number | null;
  doughMilli: number;
  rawCostKop: number;
  batchCostKop: number;
  unitCostKop: number;
  /** Позиции без цены — себестоимость неполная. */
  missingPrices: string[];
  recommendedPriceKop: number | null;
}

/** Себестоимость позиции: qtyMilli × цена / 1000 с округлением до копейки. */
export function lineCost(qtyMilli: number, unitCostKop: number): number {
  return Math.round((qtyMilli * unitCostKop) / 1000);
}

/** Рекомендуемая цена по целевой марже: цена = себестоимость / (1 − маржа). */
export function priceForMargin(unitCostKop: number, marginBp: number): number | null {
  if (marginBp >= 10000 || marginBp < 0) return null;
  return Math.ceil((unitCostKop * 10000) / (10000 - marginBp));
}

/** Маржинальность, б.п.: (цена − себестоимость) / цена. */
export function marginBp(priceKop: number, costKop: number): number | null {
  if (priceKop <= 0) return null;
  return Math.round(((priceKop - costKop) * 10000) / priceKop);
}

/** Наценка, б.п.: (цена − себестоимость) / себестоимость. */
export function markupBp(priceKop: number, costKop: number): number | null {
  if (costKop <= 0) return null;
  return Math.round(((priceKop - costKop) * 10000) / costKop);
}

export function costRecipe(r: RecipeInput): RecipeCost {
  const flourMilli = r.ingredients.filter((i) => i.role === "FLOUR").reduce((s, i) => s + i.qtyMilli, 0);
  const waterMilli = r.ingredients.filter((i) => i.role === "WATER").reduce((s, i) => s + i.qtyMilli, 0);
  const missing: string[] = [];
  let raw = 0;
  const ingredients = r.ingredients.map((i) => {
    const costKop = i.unitCostKop === null ? null : lineCost(i.qtyMilli, i.unitCostKop);
    if (costKop === null) missing.push(i.name);
    else raw += costKop;
    return { ...i, costKop, bakersBp: flourMilli > 0 ? Math.round((i.qtyMilli * 10000) / flourMilli) : null };
  });
  const batch = raw + (r.packagingCostKop ?? 0) + (r.directCostKop ?? 0);
  // Технологические потери уменьшают годный выход партии.
  const goodUnits = Math.max(1, r.yieldQty * (1 - (r.lossBp ?? 0) / 10000));
  const unit = Math.round(batch / goodUnits);
  return {
    ingredients,
    flourMilli,
    hydrationBp: flourMilli > 0 ? Math.round((waterMilli * 10000) / flourMilli) : null,
    doughMilli: r.ingredients.reduce((s, i) => s + i.qtyMilli, 0),
    rawCostKop: raw,
    batchCostKop: batch,
    unitCostKop: unit,
    missingPrices: missing,
    recommendedPriceKop: r.targetMarginBp !== null && r.targetMarginBp !== undefined ? priceForMargin(unit, r.targetMarginBp) : null,
  };
}

/** Масштабирование рецептуры на нужное количество изделий: потребность в сырье. */
export function scaleIngredients(r: Pick<RecipeInput, "yieldQty" | "ingredients">, units: number): { itemId: string; name: string; unit: string; qtyMilli: number }[] {
  const k = units / Math.max(1, r.yieldQty);
  return r.ingredients.map((i) => ({ itemId: i.itemId, name: i.name, unit: i.unit, qtyMilli: Math.round(i.qtyMilli * k) }));
}
