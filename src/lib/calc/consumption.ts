/**
 * Списание сырья по техкарте в момент продажи (режим «по техкарте при продаже»).
 * Количества — тысячные доли единицы позиции склада (для кг — граммы, для л — миллилитры, для шт — 1000 = 1 шт).
 * Модуль чистый: данные (техкарты, цены) подаёт вызывающий код, поэтому всё считается и проверяется без БД.
 */

export interface CardIngredient {
  itemId: string;
  /** На партию (yieldQty изделий), тысячные доли единицы. */
  qtyMilli: number;
}

export interface TechCard {
  yieldQty: number;
  lossBp: number | null;
  packagingCostKop: number | null;
  directCostKop: number | null;
  ingredients: CardIngredient[];
}

export interface ItemInfo {
  id: string;
  name: string;
  unit: string;
  /** Учётная цена за единицу, копейки; null — не задана. */
  costKop: number | null;
  /** Заготовка: при списании разворачивается в сырьё техкарты этой семьи. */
  semiRecipeFamilyId: string | null;
}

/** Точка подключения модификаторов кофе (молоко, сироп, размер): добавляют, заменяют или масштабируют сырьё позиции. */
export interface ConsumptionModifier {
  /** Добавить сырьё: количество на одну проданную единицу (например, сироп 20 мл). */
  add?: { itemId: string; qtyMilli: number }[];
  /** Заменить сырьё другим: например, молоко коровье → овсяное. factorBp — во сколько раз количество (10000 = 1:1). */
  replace?: { fromItemId: string; toItemId: string; factorBp?: number }[];
  /** Убрать сырьё из состава (например, «без крышки»). */
  remove?: string[];
  /** Масштаб всех позиций состава: размер напитка (15000 = в 1,5 раза больше). */
  scaleBp?: number;
}

export interface Resolver {
  cardOfFamily(familyId: string): TechCard | null;
  item(itemId: string): ItemInfo | undefined;
}

export interface ConsumptionLine {
  itemId: string;
  qtyMilli: number;
}

export interface ConsumptionPlan {
  /** Расход листовых позиций (сырьё, упаковка) на указанное количество изделий. */
  items: ConsumptionLine[];
  /** Расходы техкарты, не уходящие со склада: упаковка в рублях и прямые затраты (на всё количество). */
  extraCostKop: number;
  /** Нужные заготовки без техкарты или с циклом — списаны как обычная позиция склада. */
  warnings: string[];
}

const MAX_DEPTH = 5;

/** Число годных изделий в партии: потери уменьшают выход (как в расчёте себестоимости техкарты). */
export function goodUnits(card: Pick<TechCard, "yieldQty" | "lossBp">): number {
  return Math.max(1, card.yieldQty * (1 - (card.lossBp ?? 0) / 10000));
}

/** Применить модификаторы к уже посчитанному расходу (units — число проданных единиц). */
export function applyModifiers(base: ConsumptionLine[], modifiers: ConsumptionModifier[] | undefined, units: number): ConsumptionLine[] {
  let lines = base.map((l) => ({ ...l }));
  for (const m of modifiers ?? []) {
    if (m.scaleBp !== undefined) lines = lines.map((l) => ({ ...l, qtyMilli: Math.round((l.qtyMilli * m.scaleBp!) / 10000) }));
    for (const id of m.remove ?? []) lines = lines.filter((l) => l.itemId !== id);
    for (const r of m.replace ?? []) {
      lines = lines.map((l) => (l.itemId === r.fromItemId ? { itemId: r.toItemId, qtyMilli: Math.round((l.qtyMilli * (r.factorBp ?? 10000)) / 10000) } : l));
    }
    for (const a of m.add ?? []) lines.push({ itemId: a.itemId, qtyMilli: Math.round(a.qtyMilli * units) });
  }
  return lines;
}

function merge(lines: ConsumptionLine[]): ConsumptionLine[] {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.itemId, (m.get(l.itemId) ?? 0) + l.qtyMilli);
  return [...m].map(([itemId, qtyMilli]) => ({ itemId, qtyMilli })).filter((l) => l.qtyMilli !== 0);
}

/** Развернуть состав: вложенные заготовки заменяются сырьём их техкарт (рекурсивно, с защитой от циклов). */
function expand(lines: ConsumptionLine[], r: Resolver, path: string[], depth: number, acc: { extra: number; warnings: string[] }): ConsumptionLine[] {
  const out: ConsumptionLine[] = [];
  for (const l of lines) {
    const info = r.item(l.itemId);
    const fam = info?.semiRecipeFamilyId;
    if (!fam) {
      out.push(l);
      continue;
    }
    const card = r.cardOfFamily(fam);
    if (!card) {
      acc.warnings.push(`Заготовка «${info.name}»: нет действующей техкарты — списана как обычная позиция`);
      out.push(l);
      continue;
    }
    if (path.includes(fam) || depth >= MAX_DEPTH) {
      acc.warnings.push(`Заготовка «${info.name}»: цикл в техкартах — списана как обычная позиция`);
      out.push(l);
      continue;
    }
    // Количество заготовки в её единице учёта = число изделий её техкарты.
    const units = l.qtyMilli / 1000;
    const k = units / goodUnits(card);
    acc.extra += ((card.packagingCostKop ?? 0) + (card.directCostKop ?? 0)) * k;
    const inner = card.ingredients.map((i) => ({ itemId: i.itemId, qtyMilli: Math.round(i.qtyMilli * k) }));
    out.push(...expand(inner, r, [...path, fam], depth + 1, acc));
  }
  return out;
}

/**
 * Расход сырья на `qtyMilli` проданных изделий (в тысячных: 1000 = 1 шт) по техкарте изделия.
 * `modifiers` — подключаемые модификаторы (сейчас не используются кассой).
 */
export function planConsumption(card: TechCard, qtyMilli: number, r: Resolver, modifiers?: ConsumptionModifier[]): ConsumptionPlan {
  const units = qtyMilli / 1000;
  const k = units / goodUnits(card);
  const base = card.ingredients.map((i) => ({ itemId: i.itemId, qtyMilli: Math.round(i.qtyMilli * k) }));
  const acc = { extra: ((card.packagingCostKop ?? 0) + (card.directCostKop ?? 0)) * k, warnings: [] as string[] };
  const modified = applyModifiers(base, modifiers, units);
  const items = merge(expand(modified, r, [], 0, acc));
  return { items, extraCostKop: Math.round(acc.extra), warnings: acc.warnings };
}

export interface PlanCost {
  /** Себестоимость на всё количество; null — ни у одной позиции нет цены. */
  costKop: number | null;
  /** Позиции без цены: себестоимость неполная. */
  missingCost: string[];
  unitCosts: Map<string, number | null>;
}

export function costOfPlan(plan: ConsumptionPlan, r: Resolver): PlanCost {
  let sum = 0;
  let known = 0;
  const missing: string[] = [];
  const unitCosts = new Map<string, number | null>();
  for (const l of plan.items) {
    const info = r.item(l.itemId);
    unitCosts.set(l.itemId, info?.costKop ?? null);
    if (info?.costKop == null) {
      missing.push(info?.name ?? l.itemId);
      continue;
    }
    sum += (l.qtyMilli * info.costKop) / 1000;
    known += 1;
  }
  const hasAny = known > 0 || plan.extraCostKop > 0;
  return { costKop: hasAny ? Math.round(sum + plan.extraCostKop) : null, missingCost: missing, unitCosts };
}

/**
 * Возврат сырья при возврате покупателем: та же доля, что вернули от проданного количества.
 * Последний возврат по строке забирает остаток целиком, чтобы округления не расходились.
 */
export function proportionalReturn(
  sold: ConsumptionLine[],
  soldQtyMilli: number,
  alreadyReturned: ConsumptionLine[],
  returnQtyMilli: number,
  alreadyReturnedQtyMilli: number,
): ConsumptionLine[] {
  const done = new Map<string, number>();
  for (const l of alreadyReturned) done.set(l.itemId, (done.get(l.itemId) ?? 0) + l.qtyMilli);
  const isFinal = alreadyReturnedQtyMilli + returnQtyMilli >= soldQtyMilli;
  return sold
    .map((s) => {
      const left = s.qtyMilli - (done.get(s.itemId) ?? 0);
      const part = isFinal ? left : Math.round((s.qtyMilli * returnQtyMilli) / Math.max(1, soldQtyMilli));
      return { itemId: s.itemId, qtyMilli: Math.max(0, Math.min(left, part)) };
    })
    .filter((l) => l.qtyMilli > 0);
}
