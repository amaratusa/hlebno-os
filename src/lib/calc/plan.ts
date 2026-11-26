import type { TxInput } from "./finance";

/** План-факт бюджета по статьям за месяц (ТЗ §8 «бюджеты»). Факт — проведённые операции месяца. */
export interface BudgetLine { categoryId: string; categoryName: string; kind: "INCOME" | "EXPENSE"; plannedKop: number }

export function budgetVsActual(budgets: BudgetLine[], txs: TxInput[], month: string) {
  const fact = new Map<string, number>();
  for (const t of txs) {
    if (t.status !== "COMPLETED" || t.kind === "TRANSFER" || !t.date.startsWith(month) || !t.categoryId) continue;
    fact.set(t.categoryId, (fact.get(t.categoryId) ?? 0) + t.amountKop);
  }
  const plannedIds = new Set(budgets.map((b) => b.categoryId));
  const rows = budgets.map((b) => {
    const actual = fact.get(b.categoryId) ?? 0;
    const variance = b.kind === "EXPENSE" ? b.plannedKop - actual : actual - b.plannedKop; // >0 — хорошо
    return { ...b, actualKop: actual, varianceKop: variance, completionBp: b.plannedKop > 0 ? Math.round((actual * 10000) / b.plannedKop) : null, over: b.kind === "EXPENSE" && actual > b.plannedKop };
  });
  const unplanned = [...fact].filter(([id]) => !plannedIds.has(id)).map(([categoryId, actualKop]) => ({ categoryId, actualKop }));
  const sum = (k: "INCOME" | "EXPENSE", f: "plannedKop" | "actualKop") => rows.filter((r) => r.kind === k).reduce((s, r) => s + r[f], 0);
  return {
    rows,
    unplanned,
    totals: { incomePlan: sum("INCOME", "plannedKop"), incomeFact: sum("INCOME", "actualKop"), expensePlan: sum("EXPENSE", "plannedKop"), expenseFact: sum("EXPENSE", "actualKop") },
  };
}

/**
 * Упрощённый управленческий баланс: активы (деньги, запасы, дебиторка) и обязательства
 * (кредиторка, займы участников). Капитал = активы − обязательства. Не заменяет бухгалтерский баланс.
 */
export function managementBalance(p: { cashKop: number; stockKop: number; receivableKop: number; payableKop: number; participantLoansKop: number }) {
  const assets = p.cashKop + p.stockKop + p.receivableKop;
  const liabilities = p.payableKop + p.participantLoansKop;
  return { assets, liabilities, equity: assets - liabilities, ...p };
}
