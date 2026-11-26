import { db } from "../../db";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { loadTxInputs } from "../finance";
import { computeBalances } from "./stock";
import { accountBalances, receivablesPayables } from "@/lib/calc/finance";
import { budgetVsActual, managementBalance } from "@/lib/calc/plan";
import { participantFigures } from "@/lib/calc/investments";
import { todayMsk } from "@/lib/dates";
import { toKop } from "@/lib/money";

export async function budgetReport(ctx: AuthCtx, month: string) {
  assertPerm(ctx, "finance.view");
  const [budgets, txs, cats] = await Promise.all([
    db.financeBudget.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, month }, include: { category: true } }),
    loadTxInputs(ctx, { from: `${month}-01`, to: `${month}-31` }),
    db.financeCategory.findMany({ select: { id: true, name: true } }),
  ]);
  // Несколько строк бюджета по одной статье (разные точки) суммируются.
  const merged = new Map<string, { categoryId: string; categoryName: string; kind: "INCOME" | "EXPENSE"; plannedKop: number }>();
  for (const b of budgets) {
    if (b.category.kind === "TRANSFER") continue;
    const cur = merged.get(b.categoryId) ?? { categoryId: b.categoryId, categoryName: b.category.name, kind: b.category.kind as "INCOME" | "EXPENSE", plannedKop: 0 };
    cur.plannedKop += Number(b.plannedKop);
    merged.set(b.categoryId, cur);
  }
  const r = budgetVsActual([...merged.values()], txs.filter((t) => t.date.startsWith(month)), month);
  const names = new Map(cats.map((c) => [c.id, c.name]));
  return { month, ...r, unplanned: r.unplanned.map((u) => ({ ...u, categoryName: names.get(u.categoryId) ?? "—" })) };
}

export async function balanceSheet(ctx: AuthCtx) {
  assertPerm(ctx, "finance.view");
  const today = todayMsk();
  const [all, accounts, items, bal, loans] = await Promise.all([
    loadTxInputs(ctx, {}),
    db.account.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, isArchived: false } }),
    db.stockItem.findMany({ select: { id: true, costKop: true } }),
    computeBalances(ctx.legalEntityIds),
    can(ctx, "investments.view")
      ? db.participantLoan.findMany({ where: { participant: { legalEntityId: { in: ctx.legalEntityIds } } }, include: { repayments: true } })
      : Promise.resolve(null),
  ]);
  const cash = [...accountBalances(accounts.map((a) => ({ id: a.id, name: a.name, openingBalanceKop: toKop(a.openingBalanceKop), openingDate: a.openingDate.toISOString().slice(0, 10) })), all, today).values()].reduce((a, b) => a + b, 0);
  const cost = new Map(items.map((i) => [i.id, i.costKop === null ? null : Number(i.costKop)]));
  let stock = 0;
  let stockUnpriced = 0;
  for (const b of bal) {
    const c = cost.get(b.itemId);
    if (c === null || c === undefined) { if (b.qtyMilli > 0) stockUnpriced++; continue; }
    stock += Math.round((Math.max(0, b.qtyMilli) * c) / 1000);
  }
  const debts = receivablesPayables(all);
  const loansOutstanding = loans
    ? participantFigures([], loans.map((l) => ({ principalKop: toKop(l.principalKop), status: l.status, repayments: l.repayments.map((r) => ({ amountKop: toKop(r.amountKop), kind: r.kind, status: r.status })) })), []).loansOutstanding
    : 0;
  return {
    asOf: today,
    ...managementBalance({ cashKop: cash, stockKop: stock, receivableKop: debts.receivable, payableKop: debts.payable, participantLoansKop: loansOutstanding }),
    stockUnpriced,
    loansVisible: loans !== null,
  };
}
