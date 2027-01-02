/**
 * «ладно. Intelligence»: детерминированные расчёты плана выпечки.
 * Числа считает только алгоритм по реальным данным; ИИ может лишь объяснять их. Функции чистые.
 */

/** Количество для подписи: 1 знак после запятой, запятая как разделитель. */
export function qtyLabel(n: number): string {
  const v = Math.round(n * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
}
const factorLabel = (n: number) => n.toFixed(2).replace(".", ",");

export interface DemandInput {
  /** Среднее продаж по тому же дню недели (или базовый минимум, если истории нет). */
  historicalDemand: number;
  /** Запас, % (как bufferPct в плане выпечки). */
  bufferPct: number;
  /** Погода × календарь. */
  contextFactor: number;
  /** Активные предзаказы/заказы с выдачей на целевую дату. */
  preordersQty: number;
  onHand: number;
}

export interface DemandResult {
  /** historicalDemand × (1 + bufferPct/100) × contextFactor */
  adjustedDemand: number;
  /** max(adjustedDemand, preordersQty) */
  demandToCover: number;
  /** max(0, ceil(demandToCover − onHand)) */
  recommendedQty: number;
  preordersDriveDemand: boolean;
  explanation: string;
}

/**
 * Формула (без двойного учёта предзаказов):
 *   adjustedDemand = historicalDemand × (1 + bufferPct/100) × contextFactor
 *   demandToCover  = max(adjustedDemand, preordersQty)
 *   recommendedQty = max(0, ceil(demandToCover − onHand))
 * Предзаказы — нижняя граница спроса, а не добавка: история продаж уже включает прошлые предзаказы,
 * поэтому складывать их нельзя. Если предзаказов больше прогноза, план покрывает их полностью.
 */
export function intelligenceDemand(i: DemandInput): DemandResult {
  const adjustedDemand = Math.round(i.historicalDemand * (1 + i.bufferPct / 100) * i.contextFactor * 100) / 100;
  const demandToCover = Math.max(adjustedDemand, i.preordersQty);
  const recommendedQty = Math.max(0, Math.ceil(demandToCover - i.onHand - 1e-9));
  const preordersDriveDemand = i.preordersQty > adjustedDemand;
  const parts = [
    "история " + qtyLabel(i.historicalDemand) + " шт × запас " + i.bufferPct + "% × контекст " + factorLabel(i.contextFactor) + " = " + qtyLabel(adjustedDemand) + " шт",
  ];
  if (i.preordersQty > 0) {
    parts.push("предзаказы на дату " + qtyLabel(i.preordersQty) + " шт" + (preordersDriveDemand ? " — больше прогноза, берём их" : " — покрыты прогнозом"));
  }
  if (i.onHand > 0) parts.push("остаток " + qtyLabel(i.onHand) + " шт");
  parts.push(recommendedQty > 0 ? "выпечь " + qtyLabel(recommendedQty) + " шт" : "дополнительная выпечка не нужна");
  return { adjustedDemand, demandToCover, recommendedQty, preordersDriveDemand, explanation: "Спрос = max(история × запас × контекст, предзаказы): " + parts.join(", ") + "." };
}

export interface RecipeIngredientLite {
  itemId: string;
  name: string;
  unit: string;
  /** На партию, тысячные единицы сырья. */
  qtyMilli: number;
}

export interface LimitingIngredient {
  itemId: string;
  name: string;
  unit: string;
  onHandMilli: number;
  neededMilli: number;
  shortageMilli: number;
  maxUnits: number;
}

export interface IngredientCapacity {
  maxProducibleQty: number | null;
  limitingIngredient: LimitingIngredient | null;
  ingredientConstraint: boolean;
  note: string | null;
}

/**
 * Сколько изделий можно выпустить из текущих остатков сырья.
 * На одно изделие нужно qtyMilli / yieldQty сырья; maxProducibleQty = min по ингредиентам floor(остаток / на изделие).
 * Если техкарты или ингредиентов нет — null (без ошибки).
 */
export function ingredientCapacity(
  recipe: { yieldQty: number; ingredients: RecipeIngredientLite[] } | null | undefined,
  onHandMilliByItem: Map<string, number>,
  recommendedQty: number,
): IngredientCapacity {
  if (!recipe) return { maxProducibleQty: null, limitingIngredient: null, ingredientConstraint: false, note: null };
  const yieldQty = Math.max(1, recipe.yieldQty || 1);
  const usable = recipe.ingredients.filter((g) => g.qtyMilli > 0);
  if (!usable.length) return { maxProducibleQty: null, limitingIngredient: null, ingredientConstraint: false, note: "В техкарте нет ингредиентов — проверка сырья не выполнена" };

  let best: { g: RecipeIngredientLite; onHand: number; maxUnits: number } | null = null;
  for (const g of usable) {
    const onHand = Math.max(0, onHandMilliByItem.get(g.itemId) ?? 0);
    const perUnit = g.qtyMilli / yieldQty;
    const maxUnits = Math.floor(onHand / perUnit + 1e-9);
    if (!best || maxUnits < best.maxUnits) best = { g, onHand, maxUnits };
  }
  const maxProducibleQty = best!.maxUnits;
  if (recommendedQty <= 0 || maxProducibleQty >= recommendedQty) {
    return { maxProducibleQty, limitingIngredient: null, ingredientConstraint: false, note: "Сырья хватает на " + maxProducibleQty + " шт" };
  }
  const g = best!.g;
  const neededMilli = Math.round((g.qtyMilli * recommendedQty) / yieldQty);
  const shortageMilli = Math.max(0, neededMilli - best!.onHand);
  const limitingIngredient: LimitingIngredient = {
    itemId: g.itemId, name: g.name, unit: g.unit, onHandMilli: best!.onHand, neededMilli, shortageMilli, maxUnits: maxProducibleQty,
  };
  const note = "Хватает «" + g.name + "» только на " + maxProducibleQty + " шт — дефицит " + qtyLabel(shortageMilli / 1000) + " " + g.unit;
  return { maxProducibleQty, limitingIngredient, ingredientConstraint: true, note };
}

export type SurplusRiskLevel = "low" | "medium" | "high";

export interface SurplusRisk {
  /** Списано / продано за 14 дней, 0..0.5. */
  writeoffRate: number;
  surplusRiskLevel: SurplusRiskLevel;
  surplusRiskNote: string;
  /** plannedQty + onHand > 1,25 × demandToCover. */
  overPlanned: boolean;
}

/**
 * Риск излишков ДО выпечки:
 *   writeoffRate = min(списано за 14 дн / продано за 14 дн, 0,5)
 *   high   — списания ≥ 20% или план превышает потребность больше чем на 25%
 *   medium — списания ≥ 10%
 *   low    — иначе
 */
export function surplusRisk(i: { writeoffQty14d: number; soldQty14d: number; plannedQty: number; onHand: number; demandToCover: number }): SurplusRisk {
  const writeoffRate = i.soldQty14d > 0 ? Math.min(i.writeoffQty14d / i.soldQty14d, 0.5) : i.writeoffQty14d > 0 ? 0.5 : 0;
  const overPlanned = i.plannedQty + i.onHand > i.demandToCover * 1.25 + 1e-9 && i.plannedQty + i.onHand > 0;
  const pct = Math.round(writeoffRate * 100);
  let level: SurplusRiskLevel = "low";
  if (writeoffRate >= 0.2 || overPlanned) level = "high";
  else if (writeoffRate >= 0.1) level = "medium";
  const notes: string[] = [];
  if (level === "high" && writeoffRate >= 0.2) notes.push("Высокий риск излишков: за 14 дней списано " + pct + "% — проверьте объём перед запуском");
  else if (writeoffRate >= 0.1) notes.push("Средний риск излишков: за 14 дней списано " + pct + "%");
  if (overPlanned) notes.push("План вместе с остатком (" + qtyLabel(i.plannedQty + i.onHand) + " шт) больше потребности на 25%+ (" + qtyLabel(i.demandToCover) + " шт)");
  if (!notes.length) notes.push(i.soldQty14d > 0 ? "Низкий риск излишков: списания " + pct + "% за 14 дней" : "Низкий риск излишков: списаний за 14 дней нет");
  return { writeoffRate: Math.round(writeoffRate * 1000) / 1000, surplusRiskLevel: level, surplusRiskNote: notes.join(". "), overPlanned };
}

export interface ExpiryBatch { itemId: string; qtyMilli: number; expiryDate: string }

/** Партии (приход/выпуск) со сроком годности в окне [from, to] включительно. */
export function expiringWithin(batches: ExpiryBatch[], itemIds: Set<string>, from: string, to: string) {
  const hit = batches.filter((b) => itemIds.has(b.itemId) && b.expiryDate >= from && b.expiryDate <= to);
  return { count: hit.length, qtyMilli: hit.reduce((a, b) => a + Math.max(0, b.qtyMilli), 0) };
}
