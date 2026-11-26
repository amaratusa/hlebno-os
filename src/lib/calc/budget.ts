import { sumKop, type Kopecks } from "../money";

export type PaymentStatus = "UNPAID" | "PARTIAL" | "PAID" | "CANCELLED";

export interface BudgetPaymentInput {
  amountKop: Kopecks;
  confirmed: boolean;
}

export interface BudgetItemInput {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  plannedKop: Kopecks;
  actualCostKop: Kopecks | null;
  status: string;
  payments: BudgetPaymentInput[];
}

export interface BudgetItemFigures {
  planned: Kopecks;
  /** Фактическая стоимость: по документу, если указана, иначе подтверждённые оплаты. */
  fact: Kopecks;
  /** Подтверждённые оплаты. Неподтверждённые оплатами не считаются. */
  paid: Kopecks;
  unconfirmed: Kopecks;
  /** Остаток к оплате от суммы по документу (или плана). */
  remaining: Kopecks;
  variance: Kopecks;
  overBudget: Kopecks;
  paymentStatus: PaymentStatus;
}

export function itemFigures(item: BudgetItemInput): BudgetItemFigures {
  const paid = sumKop(item.payments.filter((p) => p.confirmed).map((p) => p.amountKop));
  const unconfirmed = sumKop(item.payments.filter((p) => !p.confirmed).map((p) => p.amountKop));
  const fact = item.actualCostKop ?? paid;
  // Отклонение считается только по позициям, где факт уже известен (документ или подтверждённая оплата).
  const hasFact = item.actualCostKop !== null || paid > 0;
  const due = item.actualCostKop ?? item.plannedKop;
  const cancelled = item.status === "CANCELLED";
  let paymentStatus: PaymentStatus;
  if (cancelled) paymentStatus = "CANCELLED";
  else if (paid <= 0) paymentStatus = "UNPAID";
  else if (paid < due) paymentStatus = "PARTIAL";
  else paymentStatus = "PAID";
  return {
    planned: item.plannedKop,
    fact,
    paid,
    unconfirmed,
    remaining: cancelled ? 0 : Math.max(due - paid, 0),
    variance: hasFact ? fact - item.plannedKop : 0,
    overBudget: Math.max(fact - item.plannedKop, 0),
    paymentStatus,
  };
}

export type BudgetWarning =
  | { type: "ITEM_OVER_PLAN"; itemId: string; name: string; amount: Kopecks }
  | { type: "CATEGORY_OVER_PLAN"; categoryId: string; name: string; amount: Kopecks }
  | { type: "PLAN_OVER_LIMIT"; amount: Kopecks }
  | { type: "FACT_OVER_LIMIT"; amount: Kopecks }
  | { type: "PAID_OVER_DUE"; itemId: string; name: string; amount: Kopecks };

export interface CategorySummary {
  categoryId: string;
  name: string;
  planned: Kopecks;
  fact: Kopecks;
  paid: Kopecks;
  variance: Kopecks;
  itemCount: number;
}

export interface BudgetSummary {
  planned: Kopecks;
  fact: Kopecks;
  paid: Kopecks;
  remaining: Kopecks;
  unconfirmed: Kopecks;
  variance: Kopecks;
  limit: Kopecks | null;
  limitLeft: Kopecks | null;
  paidPercent: number | null;
  byCategory: CategorySummary[];
  warnings: BudgetWarning[];
  itemCount: number;
}

/** Сводка сметы. Отменённые позиции не участвуют в итогах. */
export function budgetSummary(items: BudgetItemInput[], limitKop: Kopecks | null): BudgetSummary {
  const active = items.filter((i) => i.status !== "CANCELLED");
  const warnings: BudgetWarning[] = [];
  const cats = new Map<string, CategorySummary>();
  let planned = 0, fact = 0, paid = 0, remaining = 0, unconfirmed = 0, variance = 0;

  for (const item of active) {
    const f = itemFigures(item);
    planned += f.planned;
    fact += f.fact;
    paid += f.paid;
    remaining += f.remaining;
    unconfirmed += f.unconfirmed;
    variance += f.variance;
    if (f.overBudget > 0) warnings.push({ type: "ITEM_OVER_PLAN", itemId: item.id, name: item.name, amount: f.overBudget });
    const due = item.actualCostKop ?? item.plannedKop;
    if (f.paid > due) warnings.push({ type: "PAID_OVER_DUE", itemId: item.id, name: item.name, amount: f.paid - due });
    const c = cats.get(item.categoryId) ?? {
      categoryId: item.categoryId, name: item.categoryName, planned: 0, fact: 0, paid: 0, variance: 0, itemCount: 0,
    };
    c.planned += f.planned;
    c.fact += f.fact;
    c.paid += f.paid;
    c.variance += f.variance;
    c.itemCount += 1;
    cats.set(item.categoryId, c);
  }

  const byCategory = [...cats.values()];
  for (const c of byCategory) {
    if (c.variance > 0 && c.itemCount > 1) warnings.push({ type: "CATEGORY_OVER_PLAN", categoryId: c.categoryId, name: c.name, amount: c.variance });
  }
  if (limitKop !== null) {
    if (planned > limitKop) warnings.push({ type: "PLAN_OVER_LIMIT", amount: planned - limitKop });
    if (fact > limitKop) warnings.push({ type: "FACT_OVER_LIMIT", amount: fact - limitKop });
  }

  return {
    planned, fact, paid, remaining, unconfirmed,
    variance,
    limit: limitKop,
    limitLeft: limitKop === null ? null : limitKop - planned,
    paidPercent: planned > 0 ? Math.round((paid / planned) * 1000) / 10 : null,
    byCategory,
    warnings,
    itemCount: active.length,
  };
}

export function warningText(w: BudgetWarning, fmt: (k: Kopecks) => string): string {
  switch (w.type) {
    case "ITEM_OVER_PLAN": return `«${w.name}»: факт превышает план на ${fmt(w.amount)}`;
    case "CATEGORY_OVER_PLAN": return `Категория «${w.name}» превышена на ${fmt(w.amount)}`;
    case "PLAN_OVER_LIMIT": return `Плановая смета превышает лимит бюджета на ${fmt(w.amount)}`;
    case "FACT_OVER_LIMIT": return `Фактические расходы превышают лимит бюджета на ${fmt(w.amount)}`;
    case "PAID_OVER_DUE": return `«${w.name}»: оплачено больше суммы к оплате на ${fmt(w.amount)}`;
  }
}
